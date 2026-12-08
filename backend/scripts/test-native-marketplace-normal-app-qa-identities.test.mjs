import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { allowedEmails, credentialAccounts, outsideRepository, preflightIdentities } =
  require('./native-marketplace-normal-app-qa-identities.cjs');
const settings = { project: 'https://example.invalid', anon: 'synthetic-public-key' };
const accounts = () => allowedEmails.map(email => ({ email, password: 'synthetic-password' }));
const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];

function fakeAuth(overrides = {}) {
  const calls = [];
  let current = 0;
  return {
    calls,
    createClient(_url, _key, options) {
      const index = current++;
      calls.push({ action: 'create', options });
      return { auth: {
        async signInWithPassword(input) {
          calls.push({ action: 'signin', email: input.email });
          if (overrides.signinError) throw Error('Upstream secret detail');
          return { error: overrides.error || null,
            data: { session: { access_token: 'synthetic-token', refresh_token: 'synthetic-refresh' },
              user: { id: overrides.id ?? ids[index], email: overrides.email ?? input.email,
                email_confirmed_at: overrides.unverified ? null : '2026-12-01T00:00:00Z' } } };
        },
        async signOut(options) {
          calls.push({ action: 'signout', options });
          return { error: overrides.signoutError || null };
        },
      } };
    },
  };
}

test('preflight verifies real identity response shape, does not persist tokens, and signs out only each new session locally', async () => {
  const auth = fakeAuth();
  const result = await preflightIdentities(auth.createClient, accounts(), settings);
  assert.deepEqual(result.identities, allowedEmails.map((email, index) => ({ id: ids[index], email, role: 'DEALER' })));
  assert.equal(result.temporarySessionsSignedOut, true);
  assert.match(result.scope, /synthetic QA/);
  assert.ok(!JSON.stringify(result).includes('synthetic-token'));
  assert.ok(!JSON.stringify(result).includes('synthetic-refresh'));
  assert.ok(!JSON.stringify(result).includes('password'));
  assert.deepEqual(auth.calls.map(c => c.action), ['create', 'signin', 'signout', 'create', 'signin', 'signout']);
  for (const call of auth.calls.filter(c => c.action === 'signout'))
    assert.deepEqual(call.options, { scope: 'local' });
  for (const call of auth.calls.filter(c => c.action === 'create'))
    assert.deepEqual(call.options.auth, { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false });
});

test('preflight refuses unlisted, duplicated or incomplete credential input before any authentication', async () => {
  for (const value of [null, { accounts: [] }, { accounts: [accounts()[0], accounts()[0]] },
    { accounts: [{ email: 'other@example.invalid', password: 'synthetic' }, accounts()[1]] },
    { accounts: [{ email: allowedEmails[0], password: '' }, accounts()[1]] }])
    assert.throws(() => credentialAccounts(value), /Exactly two authorised/);
});

test('wrong identity or unconfirmed account always revokes its temporary session before failing', async () => {
  for (const override of [{ id: 'not-a-uuid' }, { email: 'other@example.invalid' }, { unverified: true }]) {
    const auth = fakeAuth(override);
    await assert.rejects(preflightIdentities(auth.createClient, accounts(), settings), /^Error: Authorised identity preflight failed$/);
    assert.equal(auth.calls.at(-1).action, 'signout');
    assert.equal(auth.calls.filter(c => c.action === 'signin').length, 1);
  }
});

test('upstream sign-in errors are replaced with a safe fixed message', async () => {
  const auth = fakeAuth({ signinError: true });
  await assert.rejects(preflightIdentities(auth.createClient, accounts(), settings), /^Error: Authorised identity preflight failed$/);
  assert.equal(auth.calls.filter(c => c.action === 'signin').length, 1);
});

test('failed local sign-out prevents usable identity output and prevents the next sign-in', async () => {
  const auth = fakeAuth({ signoutError: { message: 'synthetic upstream detail' } });
  await assert.rejects(preflightIdentities(auth.createClient, accounts(), settings), /^Error: Temporary preflight session local sign-out failed$/);
  assert.equal(auth.calls.filter(c => c.action === 'signin').length, 1);
});

test('credential and identity paths must be explicit JSON files outside the checkout', () => {
  assert.throws(() => outsideRepository('credentials.json'), /outside the repository/);
  assert.throws(() => outsideRepository(fileURLToPath(new URL('../credentials.json', import.meta.url))), /outside the repository/);
});
