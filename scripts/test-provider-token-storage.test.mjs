import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

function fixture(native, blocked = false) {
    const regular = new Map(), secure = new Map();
    const adapter = map => ({
        getItem: key => map.get(key) ?? null,
        setItem: (key, value) => map.set(key, value),
        removeItem: key => map.delete(key),
    });
    const window = { get localStorage() { if (blocked) throw Error('Unavailable'); return adapter(regular); } };
    const modules = {
        '@supabase/supabase-js': { createClient: (_url, _key, options) => options.auth.storage },
        'expo-secure-store': { getItemAsync: adapter(secure).getItem, setItemAsync: adapter(secure).setItem, deleteItemAsync: adapter(secure).removeItem },
        '@react-native-async-storage/async-storage': { default: adapter(regular) },
    };
    const file = native ? '../carmazium app/carmazium app/src/lib/supabase.ts' : '../src/lib/supabase.ts';
    const js = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const exports = {};
    runInNewContext(js, { exports, process: { env: {} }, window, require: name => modules[name] });
    return { storage: exports.supabase, regular, secure };
}
for (const native of [true,false]) {
    test((native ? 'native' : 'web') + ' storage strips provider tokens while preserving the application session', async () => {
        const { storage, regular, secure } = fixture(native);
        const session = { access_token: 'fixture-A', refresh_token: 'fixture-B', user: { id: 'fixture' } };
        await storage.setItem('session', JSON.stringify({ ...session, provider_token: 'apple-access', provider_refresh_token: 'apple-refresh' }));
        for (const entry of [...regular.values(), ...secure.values()]) assert.doesNotMatch(entry, /apple-access|apple-refresh/);
        if (native) assert.doesNotMatch(regular.get('session'), /fixture-A|fixture-B/);
        assert.deepEqual(JSON.parse(await storage.getItem('session')), session);
        regular.set('session', JSON.stringify({ ...JSON.parse(regular.get('session')), provider_refresh_token: 'legacy' }));
        assert.deepEqual(JSON.parse(await storage.getItem('session')), session);
        assert.doesNotMatch(regular.get('session'), /legacy/);
        await storage.removeItem('session');
        assert.equal(await storage.getItem('session'), null);
        await storage.setItem('pkce', 'opaque-verifier');
        assert.equal(await storage.getItem('pkce'), 'opaque-verifier');
    });
}
test('web does not force a blocked browser storage adapter', () => {
    assert.equal(fixture(false,true).storage, undefined);
});
