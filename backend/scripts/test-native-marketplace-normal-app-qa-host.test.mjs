import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const hostPath = fileURLToPath(new URL('./native-marketplace-normal-app-qa-host.cjs', import.meta.url));
const { qaFlags, configuration, preparedIdentities, authorizeRequest, routeAllowed, identityDatabase, buildApplication, DATABASE, PROJECT } = require(hostPath);
const ownerId = '11111111-1111-4111-8111-111111111111';
const staffId = '22222222-2222-4222-8222-222222222222';
const valid = {
    TRADE_NATIVE_NORMAL_APP_QA: '1',
    DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1:5432/' + DATABASE + '?schema=public',
    SUPABASE_URL: PROJECT, SUPABASE_ANON_KEY: 'e30.' + Buffer.from(JSON.stringify({ role: 'anon' })).toString('base64url') + '.synthetic',
    TRADE_NATIVE_NORMAL_APP_EMAILS: 'owner@example.test,staff@example.test',
};
const owner = { id: ownerId, email: 'owner@example.test', isEmailVerified: true, deletedAt: null };
const staff = { id: staffId, email: 'staff@example.test', isEmailVerified: true, deletedAt: null };

for (const [name, changes, message] of [
    ['missing opt-in', { TRADE_NATIVE_NORMAL_APP_QA: '' }, /opt-in/],
    ['remote database', { DATABASE_URL: valid.DATABASE_URL.replace('127.0.0.1', 'example.invalid') }, /Exact disposable/],
    ['wrong database port', { DATABASE_URL: valid.DATABASE_URL.replace(':5432/', ':5433/') }, /Exact disposable/],
    ['retained database', { DATABASE_URL: valid.DATABASE_URL.replace(DATABASE, 'carmazium_damage_qa') }, /Exact disposable/],
    ['preserved native evidence', { DATABASE_URL: valid.DATABASE_URL.replace(DATABASE, 'carmazium_native_marketplace_qa') }, /Exact disposable/],
    ['query host override', { DATABASE_URL: valid.DATABASE_URL + '&host=example.invalid' }, /Exact disposable/],
    ['another project', { SUPABASE_URL: 'https://example.supabase.co' }, /public Supabase/],
    ['missing public key', { SUPABASE_ANON_KEY: '' }, /public Supabase/],
    ['service key', { SUPABASE_SERVICE_KEY: 'not-a-real-key' }, /public anonymous/],
    ['service-role key', { SUPABASE_SERVICE_ROLE_KEY: 'not-a-real-key' }, /public anonymous/],
    ['secret key in public slot', { SUPABASE_ANON_KEY: 'sb_secret_synthetic' }, /public anonymous/],
    ['service JWT in public slot', { SUPABASE_ANON_KEY: 'e30.' + Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url') + '.synthetic' }, /public anonymous/],
    ['empty allowlist', { TRADE_NATIVE_NORMAL_APP_EMAILS: '' }, /allowlist/],
    ['duplicate allowlist', { TRADE_NATIVE_NORMAL_APP_EMAILS: 'owner@example.test,OWNER@example.test' }, /allowlist/],
    ['implicit staff activation', { TRADE_NATIVE_NORMAL_APP_STAFF: 'true' }, /explicitly/],
    ['implicit synthetic routing', { TRADE_NATIVE_NORMAL_APP_FIXTURE_ROUTES: 'true' }, /explicitly/],
    ['implicit provider drafts', { TRADE_NATIVE_NORMAL_APP_PROVIDER_DRAFTS: 'true' }, /explicitly/],
    ['implicit publication', { TRADE_NATIVE_NORMAL_APP_PUBLICATION: 'true' }, /explicitly/],
    ['publication without owner drafts', { TRADE_NATIVE_NORMAL_APP_PUBLICATION: '1', TRADE_NATIVE_NORMAL_APP_FIXTURE_ROUTES: '1' }, /publication requires/],
    ['publication without synthetic routes', { TRADE_NATIVE_NORMAL_APP_PUBLICATION: '1', TRADE_NATIVE_NORMAL_APP_PROVIDER_DRAFTS: '1' }, /publication requires/],
]) test('normal-app QA rejects ' + name + ' before any connection', () => {
    assert.throws(() => configuration({ ...valid, ...changes }), message);
});

test('normal-app QA keeps staff execution and synthetic routes explicitly off by default', () => {
    const settings = configuration(valid);
    assert.equal(settings.staff, false);
    assert.equal(settings.fixtureRoutes, false);
    assert.equal(settings.providerDrafts, false);
    assert.equal(settings.publication, false);
    assert.equal(configuration({ ...valid, TRADE_NATIVE_NORMAL_APP_PROVIDER_DRAFTS: '1' }).providerDrafts, true);
    assert.equal(configuration({ ...valid, TRADE_NATIVE_NORMAL_APP_PROVIDER_DRAFTS: '0' }).providerDrafts, false);
    assert.deepEqual(settings.emails, ['owner@example.test', 'staff@example.test']);
    assert.equal(configuration({ ...valid, TRADE_NATIVE_NORMAL_APP_STAFF: '1' }).staff, true);
});

test('standalone host refuses missing opt-in without loading database configuration', () => {
    const result = spawnSync(process.execPath, [hostPath], {
        encoding: 'utf8', timeout: 5000,
        env: { ...process.env, TRADE_NATIVE_NORMAL_APP_QA: '', DATABASE_URL: valid.DATABASE_URL },
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /refused to start/);
    assert.ok(!result.stderr.includes('fixture:fixture'));
});

test('prepared identities preserve their UUIDs and never create or promote accounts', async () => {
    const settings = configuration(valid);
    const db = { user: { findMany: async () => [owner, staff] } };
    assert.deepEqual(await preparedIdentities(db, settings), new Map([[owner.email, ownerId], [staff.email, staffId]]));
    for (const rows of [[owner], [owner, { ...staff, deletedAt: new Date() }],
        [owner, { ...staff, isEmailVerified: false }], [owner, { ...staff, id: 'not-a-uuid' }]]) {
        await assert.rejects(() => preparedIdentities({ user: { findMany: async () => rows } }, settings), /Prepare exact existing/);
    }
});

function boundaryFixture(identity = { id: ownerId, email: owner.email, isEmailVerified: true }, local = owner) {
    let authReads = 0, localReads = 0;
    const auth = { getSupabaseIdentity: async () => { authReads++; return identity; } };
    const db = { user: { findUnique: async () => { localReads++; return local; } } };
    const request = { headers: { authorization: 'Bearer synthetic-token' }, path: '/users/me' };
    const identities = new Map([[owner.email, ownerId], [staff.email, staffId]]);
    return { auth, db, request, identities, reads: () => [authReads, localReads] };
}
test('anonymous, cookie-only and malformed bearer requests cannot reach real controllers', async () => {
    for (const headers of [{}, { cookie: 'sid=synthetic' }, { authorization: 'Basic synthetic' }, { authorization: 'Bearer token extra' }]) {
        const f = boundaryFixture();
        assert.equal(await authorizeRequest({ ...f.request, headers }, f.auth, f.db, f.identities), 401);
        assert.deepEqual(f.reads(), [0, 0]);
    }
});

test('normal auth bridge requires body and bearer to prove the same session', async () => {
    const f = boundaryFixture();
    const request = { ...f.request, path: '/auth/supabase-session', body: { token: 'other-token' } };
    assert.equal(await authorizeRequest(request, f.auth, f.db, f.identities), 401);
    assert.deepEqual(f.reads(), [0, 0]);
    request.body.token = 'synthetic-token';
    assert.equal(await authorizeRequest(request, f.auth, f.db, f.identities), 200);
    assert.equal(Object.hasOwn(request, 'user'), false, 'the host must not bypass SessionAuthGuard');
});

test('invalid or unconfirmed Supabase identities fail before local lookup', async () => {
    for (const identity of [null, { id: ownerId, email: owner.email, isEmailVerified: false }]) {
        const f = boundaryFixture(identity);
        assert.equal(await authorizeRequest(f.request, f.auth, f.db, f.identities), 401);
        assert.deepEqual(f.reads(), [1, 0]);
    }
});

test('email fallback and unallowlisted identities cannot replace the verified UUID', async () => {
    for (const identity of [
        { id: staffId, email: owner.email, isEmailVerified: true },
        { id: ownerId, email: 'outsider@example.test', isEmailVerified: true },
    ]) {
        const f = boundaryFixture(identity);
        assert.equal(await authorizeRequest(f.request, f.auth, f.db, f.identities), 403);
        assert.deepEqual(f.reads(), [1, 0]);
    }
});

test('deleted, missing or changed local projections fail closed without repair', async () => {
    for (const local of [null, { ...owner, deletedAt: new Date() }, { ...owner, isEmailVerified: false },
        { ...owner, email: 'changed@example.test' }]) {
        const f = boundaryFixture(undefined, local);
        assert.equal(await authorizeRequest(f.request, f.auth, f.db, f.identities), 403);
    }
});

test('normal auth/profile/workspace/legal and booking routes are in scope', () => {
    for (const [method, route] of [
        ['POST', '/auth/supabase-session'], ['POST', '/auth/logout'], ['GET', '/users/me'],
        ['GET', '/dealers/workspace-context'], ['GET', '/legal/partner-agreement/status'],
        ['GET', '/services/settings'], ['GET', '/services/jobs/' + ownerId],
        ['POST', '/services/marketplace/revisions/' + ownerId + '/quotations'],
        ['POST', '/services/marketplace/quotations/' + ownerId + '/holds'],
        ['POST', '/services/marketplace/holds/' + ownerId + '/booking'],
        ['PUT', '/services/customer-permissions/staff/' + staffId],
    ]) assert.equal(routeAllowed(method, route), true, method + ' ' + route);
});

test('payments, account writes, signing, invitations and unrelated APIs stay outside scope', () => {
    for (const [method, route] of [
        ['POST', '/auth/register'], ['POST', '/auth/login'], ['POST', '/auth/send-verification'],
        ['POST', '/users/sync'], ['POST', '/users/elevate'], ['PATCH', '/users/me'], ['DELETE', '/users/me'],
        ['POST', '/users/stripe-connect/onboard'], ['POST', '/legal/partner-agreement/accept'],
        ['POST', '/dealers/staff/invite'], ['POST', '/services/jobs/from-purchase'],
        ['POST', '/services/marketplace/bookings/' + ownerId + '/checkout'],
        ['POST', '/services/jobs/' + ownerId + '/confirm'], ['POST', '/analytics/event'],
        ['GET', '/admin/users'], ['GET', '/qa/login'],
    ]) assert.equal(routeAllowed(method, route), false, method + ' ' + route);
});


test('real AuthService receives a read-only identity delegate with no automatic account sync', async () => {
    const db = { user: { findUnique: async () => owner, create: () => assert.fail('must not create') } };
    const authDb = identityDatabase(db);
    assert.equal(await authDb.user.findUnique({ where: { id: ownerId } }), owner);
    for (const method of ['create', 'createMany', 'upsert', 'update', 'updateMany', 'delete', 'deleteMany']) {
        await assert.rejects(() => authDb.user[method]({}), /Account writes are disabled/);
    }
    assert.equal(typeof db.user.create, 'function', 'the normal application DB delegate stays unchanged');
});

test('actual compiled controllers assemble without binding a port or contacting external services', async () => {
    const prior = { url: process.env.SUPABASE_URL, anon: process.env.SUPABASE_ANON_KEY, service: process.env.SUPABASE_SERVICE_KEY };
    const originalFetch = globalThis.fetch;
    let host;
    try {
        process.env.SUPABASE_URL = PROJECT;
        process.env.SUPABASE_ANON_KEY = valid.SUPABASE_ANON_KEY;
        delete process.env.SUPABASE_SERVICE_KEY;
        globalThis.fetch = async () => { throw Error('External network is forbidden in offline host tests'); };
        const db = { user: {}, onModuleInit: async () => {}, onModuleDestroy: async () => {} };
        host = await buildApplication(db, configuration(valid), new Map([[owner.email, ownerId]]));
        await host.app.init();
        assert.equal(host.app.getHttpServer().listening, false);
        assert.deepEqual(host.suppressed, { notifications: 0, emails: 0 });
    } finally {
        if (host) { await host.app.close(); await host.clearSessions(); }
        globalThis.fetch = originalFetch;
        for (const [key, value] of [['SUPABASE_URL', prior.url], ['SUPABASE_ANON_KEY', prior.anon], ['SUPABASE_SERVICE_KEY', prior.service]]) {
            if (value === undefined) delete process.env[key]; else process.env[key] = value;
        }
    }
});

test('normal provider pricing uses real private APIs while proof and storage routes remain blocked', () => {
    for (const [method, route] of [
        ['GET', '/services/capabilities/my'], ['GET', '/services/offerings/my'],
        ['GET', '/services/operations/capabilities/' + ownerId + '/verification'],
        ['GET', '/services/operations/capabilities/' + ownerId + '/operating-base'],
        ['PUT', '/services/capabilities/' + ownerId + '/transport-settings'],
        ['PUT', '/services/capabilities/' + ownerId + '/offerings/inspection'],
    ]) assert.equal(routeAllowed(method, route), true, method + ' ' + route);
    for (const [method, route] of [
        ['POST', '/services/marketplace/revisions/' + ownerId + '/publication'],
        ['POST', '/services/operations/capabilities/' + ownerId + '/operating-base'],
        ['GET', '/services/operations/capabilities/' + ownerId + '/operating-base/submissions/' + staffId + '/proof'],
        ['GET', '/services/operations/capabilities/' + ownerId + '/attachments'],
        ['POST', '/services/operations/capabilities/' + ownerId + '/attachments'],
        ['GET', '/admin/services/operations/capabilities/' + ownerId + '/operating-base'],
    ]) assert.equal(routeAllowed(method, route), false, method + ' ' + route);
});

test('assembly rejects ambient private storage keys before instantiating real document services', async () => {
    for (const key of ['SUPABASE_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) {
        const prior = process.env[key];
        try {
            process.env[key] = 'synthetic-forbidden-private-key';
            await assert.rejects(buildApplication({}, configuration(valid), new Map()), /Private storage keys are forbidden/);
        } finally {
            if (prior === undefined) delete process.env[key]; else process.env[key] = prior;
        }
    }
});

test('identity boundary reports upstream unavailability as503 without granting access or exposing details', async () => {
    const { identityBoundary } = require(hostPath);
    const f = boundaryFixture();
    f.auth.getSupabaseIdentity = async () => { throw Error('sensitive-upstream-detail'); };
    const reply = { code: 0, payload: null, status(code) { this.code = code; return this; },
        json(payload) { this.payload = payload; return this; } };
    let granted = false;
    await identityBoundary(f.auth, f.db, f.identities)(f.request, reply, () => { granted = true; });
    assert.equal(reply.code, 503);
    assert.equal(granted, false);
    assert.equal(f.reads()[1], 0);
    assert.deepEqual(reply.payload, { message: 'Authorised QA identity verification is unavailable.' });
});

test('identity boundary keeps rejected credentials401 and verified exact identities successful', async () => {
    const { identityBoundary } = require(hostPath);
    for (const [identity, expected] of [[null, 401], [{ id: ownerId, email: owner.email, isEmailVerified: true }, 200]]) {
        const f = boundaryFixture(identity);
        const reply = { code: 0, status(code) { this.code = code; return this; }, json() { return this; } };
        let granted = false;
        await identityBoundary(f.auth, f.db, f.identities)(f.request, reply, () => { granted = true; });
        assert.equal(granted ? 200 : reply.code, expected);
    }
});

test('response diagnostics contain only timestamp and status, with no request or response data', () => {
    const { responseStatusDiagnostics } = require(hostPath);
    const original = console.log;
    const output = [];
    let finished, advanced = false;
    try {
        console.log = entry => output.push(entry);
        const request = new Proxy({}, { get() { assert.fail('Diagnostics must never read request data'); } });
        responseStatusDiagnostics(request, { statusCode: 503, once(event, callback) {
            assert.equal(event, 'finish'); finished = callback;
        } }, () => { advanced = true; });
        assert.equal(advanced, true);
        assert.deepEqual(output, []);
        finished();
        assert.equal(output.length, 1);
        const record = JSON.parse(output[0]);
        assert.deepEqual(Object.keys(record).sort(), ['at', 'event', 'status']);
        assert.equal(record.event, 'normal-app-qa-response');
        assert.equal(record.status, 503);
        assert.ok(Number.isFinite(Date.parse(record.at)));
    } finally { console.log = original; }
});


// Exercise the installed compiled service behind the actual Nest factory.
test('compiled owner draft reads require explicit QA opt-in without widening publication or money routes', async () => {
    const Offerings = require('../dist/services/marketplace-offerings.service').MarketplaceOfferingsService;
    const prior = { url: process.env.SUPABASE_URL, anon: process.env.SUPABASE_ANON_KEY,
        service: process.env.SUPABASE_SERVICE_KEY, serviceRole: process.env.SUPABASE_SERVICE_ROLE_KEY };
    const originalFetch = globalThis.fetch;
    try {
        process.env.SUPABASE_URL = PROJECT;
        process.env.SUPABASE_ANON_KEY = valid.SUPABASE_ANON_KEY;
        delete process.env.SUPABASE_SERVICE_KEY; delete process.env.SUPABASE_SERVICE_ROLE_KEY;
        globalThis.fetch = async () => { throw Error('External network is forbidden in offline host tests'); };
        for (const option of [undefined, '0', '1']) {
            let reads = 0;
            const settings = configuration({ ...valid, TRADE_NATIVE_NORMAL_APP_PROVIDER_DRAFTS: option });
            const db = { user: {}, $queryRaw: async () => { reads++; return []; },
                onModuleInit: async () => {}, onModuleDestroy: async () => {} };
            const host = await buildApplication(db, settings, new Map([[owner.email, ownerId]]));
            try {
                await host.app.init();
                const service = host.app.get(Offerings);
                if (option === '1') assert.deepEqual(await service.listMine(ownerId), []);
                else await assert.rejects(service.listMine(ownerId), /Service configuration is not available/);
                assert.equal(reads, option === '1' ? 1 : 0);
                assert.equal(host.app.getHttpServer().listening, false);
                assert.deepEqual(host.suppressed, { notifications: 0, emails: 0 });
                for (const route of ['/services/marketplace/revisions/' + ownerId + '/publication',
                    '/services/marketplace/bookings/' + ownerId + '/checkout',
                    '/services/operations/jobs/' + ownerId + '/completion-evidence']) {
                    assert.equal(routeAllowed('POST', route), false);
                }
            } finally { await host.app.close(); await host.clearSessions(); }
        }
    } finally {
        globalThis.fetch = originalFetch;
        for (const [key, value] of [['SUPABASE_URL', prior.url], ['SUPABASE_ANON_KEY', prior.anon],
            ['SUPABASE_SERVICE_KEY', prior.service], ['SUPABASE_SERVICE_ROLE_KEY', prior.serviceRole]]) {
            if (value === undefined) delete process.env[key]; else process.env[key] = value;
        }
    }
});


test('isolated publication opt-in admits only the canonical revision action and keeps money and evidence blocked', () => {
    const settings = configuration({ ...valid, TRADE_NATIVE_NORMAL_APP_PROVIDER_DRAFTS: '1',
        TRADE_NATIVE_NORMAL_APP_FIXTURE_ROUTES: '1', TRADE_NATIVE_NORMAL_APP_PUBLICATION: '1' });
    const route = '/services/marketplace/revisions/' + ownerId + '/publication';
    assert.equal(settings.publication, true);
    assert.equal(routeAllowed('POST', route, settings), true);
    for (const change of [{ publication: false }, { publication: 'true' }, { providerDrafts: false }, { fixtureRoutes: false }])
        assert.equal(routeAllowed('POST', route, { ...settings, ...change }), false);
    for (const [method, path] of [['PUT', route], ['DELETE', route], ['POST', route + '/extra'],
        ['POST', '/services/marketplace/revisions/not-a-revision/publication'],
        ['POST', '/services/marketplace/bookings/' + ownerId + '/checkout'],
        ['POST', '/services/operations/jobs/' + ownerId + '/completion-evidence'],
        ['PATCH', '/users/me'], ['POST', '/admin/services/operations/capabilities/' + ownerId + '/approve']])
        assert.equal(routeAllowed(method, path, settings), false, method + ' ' + path);
    const off = configuration({ ...valid, TRADE_NATIVE_NORMAL_APP_PROVIDER_DRAFTS: '1',
        TRADE_NATIVE_NORMAL_APP_FIXTURE_ROUTES: '1', TRADE_NATIVE_NORMAL_APP_PUBLICATION: '0' });
    assert.equal(routeAllowed('POST', route, off), false);
});


test('saved-provider QA requires explicit opt-in and admits only canonical personal bookmark routes', () => {
    assert.equal(configuration(valid).savedProviders, false);
    assert.equal(configuration({ ...valid, TRADE_NATIVE_NORMAL_APP_SAVED_PROVIDERS: '0' }).savedProviders, false);
    assert.throws(() => configuration({ ...valid, TRADE_NATIVE_NORMAL_APP_SAVED_PROVIDERS: 'true' }), /explicitly/);
    const settings = configuration({ ...valid, TRADE_NATIVE_NORMAL_APP_SAVED_PROVIDERS: '1' });
    assert.equal(settings.savedProviders, true);
    for (const [method, route] of [['GET','/services/marketplace/saved-providers'], ['GET','/services/marketplace/saved-providers/providers'], ['POST','/services/marketplace/saved-providers/comparison'], ['PUT','/services/marketplace/saved-providers/'+ownerId], ['DELETE','/services/marketplace/saved-providers/'+ownerId]]) {
        assert.equal(routeAllowed(method,route),false);
        assert.equal(routeAllowed(method,route,settings),true);
    }
    for (const [method, route] of [['POST','/services/marketplace/saved-providers'], ['DELETE','/services/marketplace/saved-providers'], ['PUT','/services/marketplace/saved-providers/foreign'], ['GET','/services/marketplace/saved-providers/other'], ['PUT','/services/marketplace/saved-providers/'+ownerId+'/extra'], ['POST','/services/marketplace/bookings/'+ownerId+'/checkout'], ['POST','/users/elevate'], ['DELETE','/users/me']]) assert.equal(routeAllowed(method,route,settings),false);
});


test('public profile QA is off by default and requires an explicit canonical subset', async () => {
    const { publicProfileScope } = require(hostPath);
    assert.equal(configuration(valid).publicProfileReads, false);
    assert.deepEqual(configuration(valid).publicProfileIds, []);
    for (const changes of [
        { TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_READS: 'true' },
        { TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_READS: '1' },
        { TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_IDS: ownerId },
        { TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_READS: '0', TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_IDS: ownerId },
        { TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_READS: '1', TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_IDS: ownerId + ',' + ownerId },
        { TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_READS: '1', TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_IDS: ' ' + ownerId },
        { TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_READS: '1', TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_IDS: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' },
        { TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_READS: '1', TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_IDS: 'business-id' },
    ]) assert.throws(() => configuration({ ...valid, ...changes }), /explicit|Public profile QA/);
    const settings = configuration({ ...valid, TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_READS: '1', TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_IDS: ownerId });
    const identities = await preparedIdentities({ user: { findMany: async () => [owner, staff] } }, settings);
    assert.deepEqual([...publicProfileScope(settings, identities)], [ownerId]);
    assert.throws(() => publicProfileScope(settings, new Map([[staff.email, staffId]])), /subset/);
    await assert.rejects(() => preparedIdentities({ user: { findMany: async () => [owner, staff] } },
        { ...settings, publicProfileIds: ['33333333-3333-4333-8333-333333333333'] }), /subset/);
    await assert.rejects(() => buildApplication({}, { ...settings, publicProfileIds: [staffId] }, new Map([[owner.email, ownerId]])), /subset/);
});

test('anonymous public profile exception accepts only exact public routes and bounded query strings', () => {
    const { publicProfileReadAllowed } = require(hostPath), ids = new Set([ownerId]);
    for (const suffix of ['', '/reviews', '/reviews/given']) {
        for (const query of [{}, { page: '1', limit: '20' }, { page: '1000', limit: '50' }])
            assert.equal(publicProfileReadAllowed({ method: 'GET', path: '/profiles/' + ownerId + suffix, query }, ids), true);
        for (const query of [{ page: '0' }, { page: '1001' }, { limit: '51' }, { limit: '-1' }, { limit: '1.2' },
            { limit: '01' }, { limit: '1e1' }, { limit: 20 }, { limit: ['20', '20'] }, { limit: '9007199254740992' },
            { includePrivate: 'true' }, { userId: staffId }, []])
            assert.equal(publicProfileReadAllowed({ method: 'GET', path: '/profiles/' + ownerId + suffix, query }, ids), false);
    }
    for (const [method, route] of [
        ['POST', '/profiles/' + ownerId + '/reviews'], ['HEAD', '/profiles/' + ownerId],
        ['GET', '/profiles/' + staffId], ['GET', '/profiles/me/reviews/given'],
        ['GET', '/profiles/' + ownerId + '/'], ['GET', '/profiles/' + ownerId + '/reviews/private'],
        ['GET', '/profiles/' + ownerId + '?limit=20'], ['GET', '/profiles/' + ownerId + '/%72eviews'],
        ['GET', '/services/marketplace/providers'], ['GET', '/users/me'], ['GET', '/admin/users'],
    ]) assert.equal(publicProfileReadAllowed({ method, path: route, query: {} }, ids), false, method + ' ' + route);
});

test('public boundary never creates an identity and leaves old factory settings anonymous-denied', async () => {
    const { identityBoundary } = require(hostPath), f = boundaryFixture();
    const request = { method: 'GET', path: '/profiles/' + ownerId, headers: {}, query: {} };
    for (const settings of [undefined, {}, { publicProfileReads: false, publicProfileIds: [] },
        { publicProfileReads: true, publicProfileIds: [ownerId] }]) {
        const reply = { code: 0, status(code) { this.code = code; return this; }, json() { return this; } };
        let granted = false;
        await identityBoundary(f.auth, f.db, f.identities, settings)(request, reply, () => { granted = true; });
        assert.equal(granted ? 200 : reply.code, settings?.publicProfileReads === true ? 200 : 401);
        assert.equal(Object.hasOwn(request, 'user'), false);
        assert.equal(Object.hasOwn(request, 'session'), false);
    }
    assert.deepEqual(f.reads(), [0, 0]);
});

test('actual HTTP public reads still use canonical visibility gates and cannot expose private or unlisted routes', async () => {
    const request = require('supertest');
    const prior = { url: process.env.SUPABASE_URL, anon: process.env.SUPABASE_ANON_KEY,
        service: process.env.SUPABASE_SERVICE_KEY, serviceRole: process.env.SUPABASE_SERVICE_ROLE_KEY };
    const originalFetch = globalThis.fetch;
    let host, visible = true, reads = 0;
    try {
        process.env.SUPABASE_URL = PROJECT; process.env.SUPABASE_ANON_KEY = valid.SUPABASE_ANON_KEY;
        delete process.env.SUPABASE_SERVICE_KEY; delete process.env.SUPABASE_SERVICE_ROLE_KEY;
        globalThis.fetch = async () => { throw Error('External network is forbidden in public-profile host tests'); };
        const db = { user: { findFirst: async query => {
            reads++; assert.deepEqual(query.where, { id: ownerId, deletedAt: null, showPublicProfile: true, isEmailVerified: true });
            return visible ? { ...owner, firstName: 'Synthetic', lastName: 'Owner', showPublicProfile: true,
                role: 'BUYER', createdAt: new Date('2026-01-01'), isAddressVerified: false, location: null,
                profileImage: null, dealerProfile: null, contractorProfile: null, financePartnerProfile: null,
                insurancePartnerProfile: null, sellerProfile: null } : null;
        } }, sellerReview: { findMany: async query => {
            assert.equal(query.where.publicOnly, undefined);
            assert.deepEqual(query.where.sellerProfile.user, { isEmailVerified: true, deletedAt: null, showPublicProfile: true });
            return [];
        }, count: async () => 0 }, $transaction: async promises => Promise.all(promises),
        onModuleInit: async () => {}, onModuleDestroy: async () => {} };
        const settings = configuration({ ...valid, TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_READS: '1', TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_IDS: ownerId });
        host = await buildApplication(db, settings, new Map([[owner.email, ownerId]])); await host.app.init();
        const http = request(host.app.getHttpServer());
        const profile = await http.get('/profiles/' + ownerId).expect(200);
        assert.equal(profile.body.data.displayName, 'Synthetic Owner');
        assert.equal(Object.hasOwn(profile.body.data, 'email'), false);
        await http.get('/profiles/' + ownerId + '/reviews?limit=20').expect(200);
        await http.get('/profiles/' + ownerId + '/reviews/given?limit=20').expect(200);
        const before = reads;
        for (const route of ['/profiles/' + staffId, '/profiles/me/reviews/given', '/users/me',
            '/profiles/' + ownerId + '?includePrivate=true', '/profiles/' + ownerId + '/reviews?limit=51',
            '/profiles/' + ownerId + '/reviews?limit=20&limit=20']) await http.get(route).expect(401);
        await http.post('/profiles/' + ownerId + '/reviews').send({ rating: 5 }).expect(403);
        assert.equal(reads, before);
        visible = false;
        for (const suffix of ['', '/reviews', '/reviews/given'])
            await http.get('/profiles/' + ownerId + suffix).expect(404);
    } finally {
        if (host) { await host.app.close(); await host.clearSessions(); }
        globalThis.fetch = originalFetch;
        for (const [key, value] of [['SUPABASE_URL', prior.url], ['SUPABASE_ANON_KEY', prior.anon],
            ['SUPABASE_SERVICE_KEY', prior.service], ['SUPABASE_SERVICE_ROLE_KEY', prior.serviceRole]]) {
            if (value === undefined) delete process.env[key]; else process.env[key] = value;
        }
    }
});

test('customer charge preview needs an explicit local opt-in and never enables checkout', () => {
    const preview = 'TRADEXCHANGE_CUSTOMER_CHARGE_PREVIEW_ENABLED';
    const booking = 'TRADEXCHANGE_CUSTOMER_CHARGE_BOOKING_TEST';
    const ambient = { ...valid, [preview]: 'true', [booking]: 'true' };
    assert.throws(() => configuration({ ...ambient, TRADE_NATIVE_NORMAL_APP_CHARGE_PREVIEW: 'true' }), /explicitly/);
    for (const value of [undefined, '0', '1']) {
        const settings = configuration({ ...ambient, TRADE_NATIVE_NORMAL_APP_CHARGE_PREVIEW: value });
        const flags = qaFlags(settings);
        assert.equal(flags.get(preview), value === '1' ? 'true' : undefined);
        assert.equal(flags.get(booking), undefined);
        assert.equal(flags.get('TRADEXCHANGE_PAYMENTS_ENABLED'), undefined);
    }
    assert.equal(qaFlags({ customerChargePreview: 'true' }).get(preview), undefined);
});

test('GB discovery requires its own network opt-in and grants no road or payment flags', () => {
    const discovery = 'TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED';
    const ambient = { ...valid, [discovery]: 'true' };
    assert.throws(() => configuration({ ...ambient, TRADE_NATIVE_NORMAL_APP_GB_POSTCODE_LOOKUPS: 'yes' }), /explicitly/);
    for (const value of [undefined, '0', '1']) {
        const flags = qaFlags(configuration({ ...ambient, TRADE_NATIVE_NORMAL_APP_GB_POSTCODE_LOOKUPS: value }));
        assert.equal(flags.get(discovery), value === '1' ? 'true' : undefined);
        assert.equal(flags.get('TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED'), undefined);
        assert.equal(flags.get('TRADEXCHANGE_CUSTOMER_CHARGE_BOOKING_TEST'), undefined);
        assert.equal(flags.get('TRADEXCHANGE_CUSTOMER_CHARGE_PREVIEW_ENABLED'), undefined);
    }
    assert.equal(qaFlags({ gbPostcodeLookups: 'true' }).get(discovery), undefined);
});
