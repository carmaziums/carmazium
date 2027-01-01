import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
const ts = createRequire(new URL('../backend/package.json', import.meta.url))('typescript');
const source = readFileSync(new URL('../src/app/dashboard/dealer/inventory/page.tsx', import.meta.url), 'utf8');

// Exercise the actual page handlers and rendered controls with a tiny hook/JSX host.
// All reads and writes are fixture-only; this does not start a browser or call the backend.
async function harness() {
    const state = [], effects = [], writes = []; let slot = 0, first = true, tree, rejectWrite = false;
    const react = {
        useState(initial) {
            const index = slot++;
            if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
            return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
        },
        useEffect(fn) { if (first) effects.push(fn); },
        useMemo(fn) { return fn(); },
    };
    const items = ['car-a', 'car-b', 'accepted-car'].map((id, index) => ({
        id, title: id, slug: id, type: 'CLASSIFIED', status: index === 2 ? 'OFFER_ACCEPTED' : 'ACTIVE', price: 1000, images: [],
    }));
    const jsx = (type, props) => ({ type, props: props || {} });
    const modules = {
        react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' },
        'next/navigation': { useRouter: () => ({}), useSearchParams: () => new URLSearchParams() },
        '@/context/AuthContext': { useAuth: () => ({ user: { id: 'seller' }, profile: {}, loading: false }) },
        '@/context/DealerAccessContext': { useDealerAccess: () => ({ hasPermission: () => true }) },
        '@/config/dealerRouteConfig': { getDealerRoute: () => ({ subHeader: 'Inventory' }) },
        '@/lib/privateCarsListings': { getCompletePrivateListings: async () => items },
        '@/lib/apiClient': { apiClient: async (url, options) => {
            writes.push({ url, body: JSON.parse(options.body) });
            if (rejectWrite) throw new Error('Synthetic API failure');
            return {};
        } },
    };
    const exports = {};
    const code = ts.transpileModule(source, { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
    } }).outputText;
    runInNewContext(code, { exports, URLSearchParams, console: { error() {} },
        require: name => modules[name] || new Proxy({}, { get: (_target, key) => key === '__esModule' ? true : String(key) }),
    });
    function render() { slot = 0; tree = exports.default(); first = false; }
    function nodes(node) {
        if (Array.isArray(node)) return node.flatMap(child => nodes(child));
        if (!node || typeof node !== 'object') return [];
        return [node, ...nodes(node.props?.children)];
    }
    function text(node) {
        if (Array.isArray(node)) return node.map(text).join('');
        return node && typeof node === 'object' ? text(node.props?.children) : node == null || typeof node === 'boolean' ? '' : String(node);
    }
    const field = id => nodes(tree).find(node => node.props.id === id);
    const button = label => nodes(tree).find(node => typeof node.props.onClick === 'function' && text(node).trim() === label);
    async function click(label) { const found = button(label); assert.ok(found, 'missing ' + label); await found.props.onClick(); await new Promise(resolve => setImmediate(resolve)); render(); }
    function open(index) {
        const buttons = nodes(tree).filter(node => typeof node.props.onClick === 'function' && text(node).trim() === 'Mark sold');
        assert.ok(buttons[index], 'Missing sale button in: ' + text(tree)); buttons[index].props.onClick(); render();
    }
    function fill(id, value) { assert.ok(field(id), 'missing field ' + id); field(id).props.onChange({ target: { value } }); render(); }
    render(); for (const effect of effects) await effect(); await new Promise(resolve => setImmediate(resolve)); render();
    return { open, fill, click, field, writes, text: () => text(tree), fail: () => { rejectWrite = true; } };
}

test('cancel/reopen and successful save clear buyer contacts before the next vehicle', async () => {
    const page = await harness();
    page.open(0); page.fill('sold-buyer-name', 'Buyer A'); page.fill('sold-buyer-email', 'a@customer-mail.co.uk');
    await page.click('Cancel'); page.open(1);
    assert.equal(page.field('sold-buyer-name').props.value, '');
    assert.equal(page.field('sold-buyer-email').props.value, '');
    await page.click('Confirm Sold');
    assert.deepEqual(page.writes, [{ url: '/listings/car-b/status', body: { status: 'SOLD' } }]);
    page.open(0); page.fill('sold-buyer-email', '  a@customer-mail.co.uk  ');
    await page.click('Confirm Sold'); page.open(1);
    assert.equal(page.field('sold-buyer-email').props.value, '');
    assert.equal(page.writes[1].body.buyerEmail, 'a@customer-mail.co.uk');
});

test('accepted-offer sale uses its recorded buyer and hides manual contact overrides', async () => {
    const page = await harness(); page.open(0); page.fill('sold-buyer-email', 'unrelated@customer-mail.co.uk');
    await page.click('Cancel'); page.open(2);
    assert.equal(page.field('sold-buyer-email'), undefined);
    assert.match(page.text(), /buyer from the accepted offer is already recorded/);
    await page.click('Confirm Sold');
    assert.deepEqual(page.writes, [{ url: '/listings/accepted-car/status', body: { status: 'SOLD' } }]);
});

test('invalid buyer email prevents submission; API errors remain visible for correction', async () => {
    const page = await harness(); page.open(0); page.fill('sold-buyer-email', 'invalid');
    await page.click('Confirm Sold'); assert.equal(page.writes.length, 0);
    assert.match(page.text(), /Enter a valid buyer email/);
    page.fill('sold-buyer-email', 'valid@customer-mail.co.uk'); page.fail();
    await page.click('Confirm Sold'); assert.match(page.text(), /Synthetic API failure/);
    assert.equal(page.field('sold-buyer-email').props.value, 'valid@customer-mail.co.uk');
});
