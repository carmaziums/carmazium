import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Load the real registry dependencies; the legacy behavioral fixtures below are
// unchanged by the additional schema-2 overload.
const loaded = new Map()
function load(file) {
  if (loaded.has(file)) return loaded.get(file)
  const module = { exports: {} }
  loaded.set(file, module.exports)
  const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const require = name => {
    if (!name.startsWith('./')) throw new Error('Unexpected marker dependency: ' + name)
    return load(resolve(dirname(file), name + '.ts'))
  }
  new Function('module', 'exports', 'require', compiled)(module, module.exports, require)
  return module.exports
}
const { buildBuyerDamagePins } = load(fileURLToPath(new URL('../src/lib/damageMarkers.ts', import.meta.url)))

test('seller-tapped coordinates are retained exactly and numbered with their matching reports', () => {
  const pins = buildBuyerDamagePins([
    { id: 'a', part: 'boot', type: 'DENT - Small dent', imageUrl: 'https://example.test/damage.jpg',
      coords: { surfacePoint: { fx: 0.51, fy: 0.42, fz: 0.09 } } },
  ])
  assert.deepEqual(pins, [{
    id: 'a', number: 1, zone: 'boot',
    point: { fx: 0.51, fy: 0.42, fz: 0.09 },
    type: 'DENT', hasPhoto: true, approximate: false,
  }])
})

test('legacy Boot records become TWO numbered approximate rear markers rather than vanishing', () => {
  const pins = buildBuyerDamagePins([
    { id: 'boot-a', part: 'Boot', type: 'OTHER - Change boot and back bumper' },
    { id: 'boot-b', part: 'Boot', type: 'OTHER - Original replacement parts' },
  ])
  assert.equal(pins.length, 2)
  assert.deepEqual(pins.map(p => p.number), [1, 2])
  assert.deepEqual(pins.map(p => p.id), ['boot-a', 'boot-b'])
  assert.ok(pins.every(p => p.approximate && p.zone === 'Boot' && p.point.fz < 0.4))
})

test('recognized manually chosen areas get an approximate zone marker, not an exact claim', () => {
  const pins = buildBuyerDamagePins([
    { id: 'x', part: 'Back Bumper', type: 'SCUFF', coords: { surfacePoint: { fx: -2, fy: 0.2, fz: 0.1 } } },
    { id: 'y', part: 'Front Bumper', type: 'SCRATCH' },
  ])
  assert.equal(pins.length, 2)
  assert.ok(pins[0].point.fz < 0.4)
  assert.ok(pins[1].point.fz > 0.6)
  assert.ok(pins.every(p => p.approximate))
})

test('unknown custom areas and interior reports remain in detail cards; no invented 3D impact position', () => {
  const pins = buildBuyerDamagePins([
    { id: 'custom', part: 'Somewhere by engine bay', type: 'OTHER' },
    { id: 'interior', part: 'dashboard', type: 'OTHER' },
    { id: 'valid', part: 'roof', type: 'CRACK', coords: { surfacePoint: { fx: 0.5, fy: 0.8, fz: 0.5 } } },
  ])
  assert.deepEqual(pins.map(p => p.id), ['valid'])
  assert.equal(pins[0].number, 3)
  assert.equal(pins[0].approximate, false)
})

test('no records means no markers; no public blanket plus controls', () => {
  assert.deepEqual(buildBuyerDamagePins([]), [])
})

test('changed reference family cannot reuse an exact point as a precise marker',()=>{const r={id:'a',part:'boot',coords:{surfacePoint:{fx:.5,fy:.4,fz:.1},referenceBodyType:'SUV'}};assert.equal(buildBuyerDamagePins([r],'SEDAN')[0].approximate,true);assert.equal(buildBuyerDamagePins([r],'CROSSOVER')[0].approximate,false);assert.deepEqual(r.coords.surfacePoint,{fx:.5,fy:.4,fz:.1});});
