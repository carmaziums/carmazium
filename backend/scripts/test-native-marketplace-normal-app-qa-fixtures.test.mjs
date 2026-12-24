import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { verifiedIdentities, offering, seedFixtures } = require('./native-marketplace-normal-app-qa-fixtures.cjs');
const { offeringMissingFields, parseOfferingConfiguration } = require('../dist/services/marketplace-offering-config.js');
const ids = [
  { id: '11111111-1111-4111-8111-111111111111', email: 'afaqiftikhar@gmail.com', role: 'DEALER' },
  { id: '22222222-2222-4222-8222-222222222222', email: 'afaq_a1@yahoo.com', role: 'DEALER' },
];
test('fixture identities require the completed exact-account preflight and distinct canonical UUIDs', () => {
  assert.deepEqual(verifiedIdentities({ temporarySessionsSignedOut: true, identities: ids }), ids);
  for (const value of [{ identities: ids }, { temporarySessionsSignedOut: true, identities: [] },
    { temporarySessionsSignedOut: true, identities: [{ ...ids[0], id: 'synthetic' }, ids[1]] },
    { temporarySessionsSignedOut: true, identities: [ids[0], { ...ids[1], email: 'other@example.invalid' }] },
    { temporarySessionsSignedOut: true, identities: [ids[0], { ...ids[1], id: ids[0].id }] }])
    assert.throws(() => verifiedIdentities(value));
});
test('all eight synthetic provider offerings pass the actual configuration/publication requirements', () => {
  for (const supplier of [false, true]) for (const category of ['delivery', 'collection', 'recovery', 'inspection']) {
    const config = offering(category, supplier);
    assert.deepEqual(offeringMissingFields(category, config), []);
    assert.doesNotThrow(() => parseOfferingConfiguration(category, config));
    assert.match(config.description, /Isolated QA fixture/);
    assert.equal(config.availability.weekly.length, 7);
    assert.equal(config.availability.bookingMode, 'PROVIDER_CONFIRMED');
  }
});
test('fixture seeding refuses retained rows or any other database before writing', async () => {
  for (const [name, users] of [['carmazium_damage_qa', 0], ['carmazium_native_normal_app_qa_20261205', 1]]) {
    let wrote = false;
    const db = { $transaction: async callback => callback({
      $queryRawUnsafe: async () => [{ name }], user: { count: async () => users,
        create: async () => { wrote = true; throw Error('Write must not be reached'); } },
    }) };
    await assert.rejects(seedFixtures(db, ids), /empty exact disposable database/);
    assert.equal(wrote, false);
  }
});
