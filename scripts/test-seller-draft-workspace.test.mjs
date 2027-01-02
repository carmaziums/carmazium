import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('..', import.meta.url));
const OWNER = 'seller-one';
const TOKEN = 'test.' + Buffer.from(JSON.stringify({ sub: OWNER })).toString('base64url') + '.test';

function modules(selection, pathname = '/sell', browser = true) {
  const writes = [];
  const saved = new Map(selection === undefined ? [] : [['carmazium-workspace-v1',
    typeof selection === 'string' ? selection : JSON.stringify(selection)]]);
  const window = browser ? {
    location: { pathname },
    sessionStorage: {
      getItem: key => saved.get(key) ?? null,
      setItem: (key, value) => { writes.push({ key, value }); saved.set(key, value); },
      removeItem: key => { writes.push({ key }); saved.delete(key); },
    },
  } : undefined;
  const cache = new Map();
  function load(file) {
    file = resolve(root, file);
    if (cache.has(file)) return cache.get(file);
    const module = { exports: {} };
    cache.set(file, module.exports);
    const code = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function('require', 'module', 'exports', 'window', code)(name => {
      if (name.startsWith('.')) return load(resolve(dirname(file), name + '.ts'));
      throw Error('Unexpected dependency: ' + name);
    }, module, module.exports, window);
    return module.exports;
  }
  return {
    helper: load('src/lib/sellerDraftWorkspace.ts'),
    apiWorkspace: load('src/lib/dashboardWorkspace.ts'),
    isolation: load('src/lib/sellerDraftIsolation.ts'),
    writes, saved,
  };
}

test('seller draft workspace matches the actual request-header selection on normal listing routes', () => {
  for (const [selection, expected] of [
    [undefined, 'default'],
    [{ userId: OWNER, id: 'personal' }, 'personal'],
    [{ userId: OWNER, id: 'dealer:business-a' }, 'dealer:business-a'],
    [{ userId: OWNER, id: 'dealer:business-b' }, 'dealer:business-b'],
    [{ userId: OWNER, id: 'provider' }, 'default'],
    [{ userId: OWNER, id: 'dealer' }, 'default'],
    [{ userId: OWNER, id: 'dealer:bad/name' }, 'default'],
    [{ userId: OWNER, id: 'dealer:' }, 'default'],
    [{ userId: 'another-login', id: 'dealer:business-a' }, 'default'],
    ['{malformed', 'default'],
  ]) {
    for (const path of ['/sell', '/dashboard/dealer', '/dashboard/dealership/listings', '/services/jobs/']) {
      const { helper, apiWorkspace, writes } = modules(selection, path);
      const effectiveHeader = apiWorkspace.workspaceRequestHeader(TOKEN)['X-Carmazium-Workspace'] ?? 'default';
      assert.equal(effectiveHeader, expected);
      assert.equal(helper.getSellerDraftWorkspace(OWNER), effectiveHeader);
      assert.deepEqual(writes, [], 'Reading a workspace must not alter a stored selection');
    }
  }
});

test('personal deep links override a stored dealer or foreign-user selection exactly as the API does', () => {
  for (const pathname of ['/dashboard/user', '/dashboard/user/sell', '/dashboard/buyer/listings', '/dashboard/seller/listings', '/services/jobs']) {
    for (const userId of [OWNER, 'another-login']) {
      const { helper, apiWorkspace } = modules({ userId, id: 'dealer:business-a' }, pathname);
      assert.equal(helper.getSellerDraftWorkspace(OWNER), 'personal');
      assert.equal(helper.getSellerDraftWorkspace(OWNER), apiWorkspace.workspaceRequestHeader(TOKEN)['X-Carmazium-Workspace']);
    }
  }
});

test('explicit route input and server rendering have deterministic scope without credentials', () => {
  const { helper } = modules({ userId: OWNER, id: 'dealer:business-a' }, '/sell');
  assert.equal(helper.getSellerDraftWorkspace(OWNER, '/dashboard/seller/edit'), 'personal');
  const server = modules(undefined, '/sell', false).helper;
  assert.equal(server.getSellerDraftWorkspace(OWNER), 'default');
  assert.equal(server.getSellerDraftWorkspace(OWNER, '/dashboard/seller/edit'), 'personal');
});

test('personal, default and each dealership receive independent complete draft/check-out key sets', () => {
  const { helper, isolation, writes } = modules(undefined);
  const legacy = isolation.sellerDraftKeys(OWNER);
  const scopes = ['personal', 'default', 'dealer:business-a', 'dealer:business-b'];
  const all = [];
  for (const workspace of scopes) {
    const keys = helper.sellerWorkspaceDraftKeys(OWNER, workspace);
    assert.deepEqual(Object.keys(keys), Object.keys(legacy));
    assert.deepEqual(keys, helper.sellerWorkspaceDraftKeys(OWNER, workspace));
    for (const field of Object.keys(legacy)) {
      assert.notEqual(keys[field], legacy[field]);
      assert.ok(keys[field].endsWith(':workspace:' + workspace));
      all.push(keys[field]);
    }
  }
  const other = helper.sellerWorkspaceDraftKeys('seller-two', 'dealer:business-a');
  assert.ok(Object.values(other).every(key => !all.includes(key)));
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(writes, [], 'New key derivation must leave unattributed user-only drafts untouched');
});

test('invalid owner or workspace cannot produce a usable draft namespace', () => {
  const { helper } = modules(undefined);
  for (const owner of ['', '../seller', 'seller:other', 'x'.repeat(129)]) {
    assert.equal(helper.sellerWorkspaceDraftKeys(owner, 'personal'), null);
  }
  for (const workspace of ['', 'provider', 'dealer', 'dealer:', 'dealer:bad/name', 'dealer:' + 'x'.repeat(129)]) {
    assert.equal(helper.sellerWorkspaceDraftKeys(OWNER, workspace), null);
  }
});
