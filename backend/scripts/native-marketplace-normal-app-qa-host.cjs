// Full normal application entry/auth/navigation QA, against isolated real controllers.
// No AppModule, schedulers, account creation/promotion, outbound messaging or payment clients.
// Run only after separately preparing the exact disposable database and matching real identities.
const { createRequire } = require('node:module');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const backend = path.resolve(__dirname, '..');
const req = createRequire(path.join(backend, 'package.json'));
const DATABASE = 'carmazium_native_normal_app_qa_20261205';
const PROJECT = 'https://bwtnzmevjlowwronylxm.supabase.co';
const PORT = 3110;
const ORIGINS = ['http://127.0.0.1:3000', 'http://localhost:3000'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function configuration(env = process.env) {
    if (env.TRADE_NATIVE_NORMAL_APP_QA !== '1') throw Error('Explicit normal-app QA opt-in required');
    let url;
    try { url = new URL(env.DATABASE_URL || ''); } catch { throw Error('Exact disposable normal-app database required'); }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1'
        || url.port !== '5432' || url.pathname !== '/' + DATABASE || url.hash
        || [...url.searchParams].some(([key, value]) => key !== 'schema' || value !== 'public'))
        throw Error('Exact disposable normal-app database required');
    if (env.SUPABASE_URL !== PROJECT || !env.SUPABASE_ANON_KEY)
        throw Error('Existing authorised public Supabase configuration required');
    let publicKey = env.SUPABASE_ANON_KEY.startsWith('sb_publishable_');
    if (!publicKey) {
        try { publicKey = JSON.parse(Buffer.from(env.SUPABASE_ANON_KEY.split('.')[1], 'base64url').toString()).role === 'anon'; }
        catch { publicKey = false; }
    }
    if (!publicKey || env.SUPABASE_SERVICE_KEY || env.SUPABASE_SERVICE_ROLE_KEY)
        throw Error('Only a public anonymous Supabase key is allowed in this host');
    const emails = (env.TRADE_NATIVE_NORMAL_APP_EMAILS || '').split(',').map(v => v.trim().toLowerCase());
    if (!emails.length || emails.length > 10 || emails.some(v => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))
        || new Set(emails).size !== emails.length)
        throw Error('Distinct existing-account email allowlist required');
    for (const key of ['TRADE_NATIVE_NORMAL_APP_GB_POSTCODE_LOOKUPS', 'TRADE_NATIVE_NORMAL_APP_CHARGE_PREVIEW', 'TRADE_NATIVE_NORMAL_APP_STAFF', 'TRADE_NATIVE_NORMAL_APP_FIXTURE_ROUTES', 'TRADE_NATIVE_NORMAL_APP_PROVIDER_DRAFTS', 'TRADE_NATIVE_NORMAL_APP_PUBLICATION', 'TRADE_NATIVE_NORMAL_APP_SAVED_PROVIDERS', 'TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_READS']) {
        if (env[key] !== undefined && !['0', '1'].includes(env[key])) throw Error('QA option must be explicitly 0 or 1');
    }
    if (env.TRADE_NATIVE_NORMAL_APP_PUBLICATION === '1' &&
        (env.TRADE_NATIVE_NORMAL_APP_PROVIDER_DRAFTS !== '1' || env.TRADE_NATIVE_NORMAL_APP_FIXTURE_ROUTES !== '1'))
        throw Error('QA publication requires explicit owner drafts and synthetic routes');
    const publicProfileReads = env.TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_READS === '1';
    const publicProfileIds = env.TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_IDS
        ? env.TRADE_NATIVE_NORMAL_APP_PUBLIC_PROFILE_IDS.split(',') : [];
    validatePublicProfileConfiguration(publicProfileReads, publicProfileIds);
    return Object.freeze({
        publicProfileReads, publicProfileIds: Object.freeze(publicProfileIds),
        databaseUrl: url.toString(), emails: Object.freeze(emails), project: PROJECT,
        anon: env.SUPABASE_ANON_KEY, staff: env.TRADE_NATIVE_NORMAL_APP_STAFF === '1',
        gbPostcodeLookups: env.TRADE_NATIVE_NORMAL_APP_GB_POSTCODE_LOOKUPS === '1',
        customerChargePreview: env.TRADE_NATIVE_NORMAL_APP_CHARGE_PREVIEW === '1',
        fixtureRoutes: env.TRADE_NATIVE_NORMAL_APP_FIXTURE_ROUTES === '1',
        providerDrafts: env.TRADE_NATIVE_NORMAL_APP_PROVIDER_DRAFTS === '1',
        publication: env.TRADE_NATIVE_NORMAL_APP_PUBLICATION === '1',
        savedProviders: env.TRADE_NATIVE_NORMAL_APP_SAVED_PROVIDERS === '1',
    });
}

const READS = [
    /^\/auth\/me$/, /^\/users\/me$/, /^\/dealers\/(workspace-context|access|staff)$/,
    /^\/legal\/partner-agreement\/(document|status)$/,
    /^\/services\/(settings|jobs\/my|jobs\/[^/]+|customer-permissions\/team|team)$/,
    /^\/services\/marketplace\/(providers|purchases\/context|bookings\/[^/]+|quotations\/[^/]+\/availability|revisions\/[^/]+\/readiness)$/,
    /^\/profiles\/[^/]+(?:\/reviews(?:\/given)?)?$/,
    /^\/services\/(capabilities\/my|offerings\/my)$/,
    /^\/services\/operations\/capabilities\/[^/]+\/(verification|operating-base)$/,
];
const WRITES = [
    ['POST', /^\/auth\/(supabase-session|logout)$/],
    ['POST', /^\/services\/marketplace\/(comparison|revisions\/[^/]+\/quotations|quotations\/[^/]+\/holds|holds\/[^/]+\/(booking|cancel)|bookings\/[^/]+\/action)$/],
    ['PUT', /^\/services\/customer-permissions\/staff\/[^/]+$/],
    ['PUT', /^\/services\/capabilities\/[^/]+\/(transport-settings|offerings\/inspection)$/],
];
function routeAllowed(method, route, settings = {}) {
    if (route.startsWith('/services/marketplace/saved-providers')) {
        if (settings.savedProviders !== true) return false;
        if (method === 'GET') return /^\/services\/marketplace\/saved-providers(?:\/providers)?$/.test(route);
        if (method === 'POST') return route === '/services/marketplace/saved-providers/comparison';
        return ['PUT', 'DELETE'].includes(method) && /^\/services\/marketplace\/saved-providers\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(route);
    }
    if (method === 'POST' && /^\/services\/marketplace\/revisions\/[0-9a-f-]{36}\/publication$/i.test(route))
        return settings.publication === true && settings.providerDrafts === true && settings.fixtureRoutes === true;
    return method === 'GET' ? READS.some(pattern => pattern.test(route))
        : WRITES.some(([verb, pattern]) => verb === method && pattern.test(route));
}

// Opt-in is only appropriate for separately prepared synthetic public profile data.
// IDs are User IDs, not DealerProfile/business IDs. Genuine public gates still run.
function validatePublicProfileConfiguration(enabled, ids) {
    if (!Array.isArray(ids) || ids.length > 10 || new Set(ids).size !== ids.length ||
        ids.some(id => typeof id !== 'string' || !uuid.test(id) || id !== id.toLowerCase()) ||
        (enabled === true ? ids.length === 0 : ids.length !== 0))
        throw Error('Public profile QA requires explicit canonical IDs and opt-in');
}
function publicProfileScope(settings = {}, identities) {
    const ids = settings.publicProfileIds ?? [];
    validatePublicProfileConfiguration(settings.publicProfileReads, ids);
    if (settings.publicProfileReads !== true) return new Set();
    const prepared = new Set(identities.values());
    if (ids.some(id => !prepared.has(id)))
        throw Error('Public profile QA IDs must be a subset of prepared synthetic identities');
    return new Set(ids);
}
function publicProfileReadAllowed(request, ids) {
    if (request.method !== 'GET' || !ids.size) return false;
    const match = /^\/profiles\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/reviews(?:\/given)?)?$/.exec(request.path);
    if (!match || !ids.has(match[1])) return false;
    const query = request.query ?? {};
    if (!query || typeof query !== 'object' || Array.isArray(query)) return false;
    return Object.entries(query).every(([key, value]) =>
        ['page', 'limit'].includes(key) && typeof value === 'string' && /^[1-9][0-9]*$/.test(value) &&
        Number.isSafeInteger(Number(value)) && Number(value) <= (key === 'limit' ? 50 : 1000));
}

async function preparedIdentities(db, settings) {
    const rows = await db.user.findMany({
        where: { email: { in: settings.emails } },
        select: { id: true, email: true, deletedAt: true, isEmailVerified: true },
    });
    if (rows.length !== settings.emails.length || rows.some(row =>
        !uuid.test(row.id) || row.deletedAt || !row.isEmailVerified
        || !settings.emails.includes(row.email.toLowerCase())))
        throw Error('Prepare exact existing verified identities in the disposable database first');
    const identities = new Map(rows.map(row => [row.email.toLowerCase(), row.id]));
    publicProfileScope(settings, identities);
    return identities;
}

// Never supplies req.user or bypasses SessionAuthGuard. The controller still authenticates.
// Actual application login supplies this bearer and the normal bridge body, not /qa/login.
async function authorizeRequest(request, auth, db, identities) {
    const authorization = request.headers.authorization;
    const match = typeof authorization === 'string' && /^Bearer ([^\s]+)$/.exec(authorization);
    if (!match || match[1].length > 8192) return 401;
    const token = match[1];
    if (request.path === '/auth/supabase-session' && request.body?.token !== token) return 401;
    const identity = await auth.getSupabaseIdentity(token);
    if (!identity || !identity.isEmailVerified) return 401;
    const email = identity.email?.trim().toLowerCase();
    if (!identities.has(email) || identities.get(email) !== identity.id) return 403;
    const local = await db.user.findUnique({
        where: { id: identity.id },
        select: { id: true, email: true, deletedAt: true, isEmailVerified: true },
    });
    if (!local || local.deletedAt || !local.isEmailVerified || local.email.toLowerCase() !== email) return 403;
    return 200;
}


// Keep AuthService's real verifier/session logic, but disable its general auto-sync
// writes in this host. Fixture preparation, including verified UUIDs, is separate.
function identityDatabase(db) {
    const blocked = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'updateManyAndReturn', 'upsert', 'delete', 'deleteMany']);
    const users = new Proxy(db.user, { get(target, key) {
        if (blocked.has(key)) return async () => { throw Error('Account writes are disabled in normal-app QA'); };
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
    } });
    return new Proxy(db, { get(target, key) {
        if (key === 'user') return users;
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
    } });
}

// Diagnostics deliberately omit URLs, account IDs, headers, bodies and upstream errors.
function responseStatusDiagnostics(_request, response, next) {
    response.once('finish', () => console.log(JSON.stringify({
        event: 'normal-app-qa-response', at: new Date().toISOString(), status: response.statusCode,
    })));
    next();
}

function identityBoundary(auth, db, identities, settings = {}) {
    const publicIds = publicProfileScope(settings, identities);
    return async (request, response, next) => {
        try {
            // Only the three genuinely public controller reads may be anonymous.
            // Never attach an identity or bypass a controller's SessionAuthGuard.
            if (publicProfileReadAllowed(request, publicIds)) return next();
            const status = await authorizeRequest(request, auth, db, identities);
            if (status !== 200) return response.status(status).json({ message: status === 401
                ? 'A verified existing-account bearer session is required.'
                : 'The verified identity does not match an allowlisted local QA projection.' });
            next();
        } catch {
            response.status(503).json({ message: 'Authorised QA identity verification is unavailable.' });
        }
    };
}

function qaFlags(settings) {
    const enabled = new Set(['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_CAPACITY_HOLDS_ENABLED', 'TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED']);
    if (settings.staff) enabled.add('TRADEXCHANGE_STAFF_PURCHASES_ENABLED');
    if (settings.fixtureRoutes) enabled.add('TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED');
    if (settings.providerDrafts === true) enabled.add('TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED');
    // Explicit network opt-in for public GB postcode lookups. Road routing stays separate.
    if (settings.gbPostcodeLookups === true) enabled.add('TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED');
    if (settings.customerChargePreview === true) enabled.add('TRADEXCHANGE_CUSTOMER_CHARGE_PREVIEW_ENABLED');
    // Deliberately does not pass through ambient production keys or unrelated feature flags.
    return { get: key => enabled.has(key) ? 'true' : key === 'FRONTEND_URL' ? ORIGINS[0] : undefined };
}

async function buildApplication(db, settings, identities) {
    publicProfileScope(settings, identities);
    if (process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)
        throw Error('Private storage keys are forbidden in normal-app QA');
    req('reflect-metadata');
    const get = (file, name) => require(path.join(backend, 'dist', file))[name];
    const { Test } = req('@nestjs/testing');
    const { ValidationPipe } = req('@nestjs/common');
    const { ThrottlerModule } = req('@nestjs/throttler');
    const express = req('express'), session = req('express-session');
    const Prisma = get('prisma/prisma.service', 'PrismaService');
    const Auth = get('auth/auth.service', 'AuthService');
    const Users = get('users/users.service', 'UsersService');
    const Dealers = get('dealers/dealers.service', 'DealersService');
    const Receipt = get('dealers/purchase-receipt-pdf.service', 'PurchaseReceiptPdfService');
    const KycDocs = get('dealers/kyc-documents.service', 'KycDocumentsService');
    const Agreement = get('partner-agreement/partner-agreement.service', 'PartnerAgreementService');
    const Catalogue = get('services/marketplace-catalogue.service', 'MarketplaceCatalogueService');
    const Reservations = get('services/marketplace-reservations.service', 'MarketplaceReservationsService');
    const Saved = settings.savedProviders === true ? get('services/marketplace-saved-providers.service', 'MarketplaceSavedProvidersService') : null;
    const Bookings = get('services/marketplace-bookings.service', 'MarketplaceBookingsService');
    const Permissions = get('services/service-customer-permissions.service', 'ServiceCustomerPermissionsService');
    const Services = get('services/services.service', 'ServicesService');
    const Offerings = get('services/marketplace-offerings.service', 'MarketplaceOfferingsService');
    const Operations = get('services/service-operations.service', 'ServiceOperationsService');
    const Bases = get('services/business-operating-base.service', 'BusinessOperatingBaseService');
    const Team = get('services/trade-team.service', 'TradeTeamService');
    const Profiles = get('profiles/profiles.service', 'ProfilesService');
    const workspace = get('dealers/dealer-workspace-context', 'dealerWorkspaceMiddleware');
    const flags = qaFlags(settings);
    const suppressed = { notifications: 0, emails: 0 };
    const notifications = { create: async () => { suppressed.notifications++; return {}; } };
    const email = new Proxy({}, { get: () => async () => { suppressed.emails++; return {}; } });
    const payments = {
        isStripeInTestMode: () => false,
        getStripeClient: async () => { throw Error('Payments are disabled in normal-app QA'); },
        refreshConnectAccountReadiness: async () => ({ ready: false }),
    };
    const auth = new Auth(identityDatabase(db), email);
    const catalogue = new Catalogue(db, flags);
    if (settings.fixtureRoutes) {
        const route = precision => ({
            distanceMillimetres: precision === 'ADDRESS_ESTIMATE' ? 80467200 : 77248512,
            attribution: 'Synthetic isolated QA road response; no real routing acceptance', precision,
        });
        catalogue.routing = {
            postcodeRoute: async () => route('POSTCODE_ESTIMATE'),
            addressRoute: async () => route('ADDRESS_ESTIMATE'),
            verifyAddress: async () => ({ attribution: 'Synthetic isolated QA property' }),
        };
    }
    const reservations = new Reservations(db, flags, catalogue);
    const services = new Services(db, notifications, email, payments, flags);
    // Real document services remain fail-closed without forbidden private keys.
    // The allowlist never admits upload or signed-proof requests.
    const documents = new KycDocs(db);
    const providers = [
        [Prisma, db], [Auth, auth], [Users, new Users(db, email, flags)],
        [Dealers, new Dealers(db, email, notifications, flags)], [Receipt, {}], [KycDocs, documents],
        [Agreement, new Agreement(db)], [Catalogue, catalogue], [Reservations, reservations],
        [Bookings, new Bookings(db, flags, catalogue, reservations, payments, services)],
        [Permissions, new Permissions(db, flags)], [Services, services],
        [Team, new Team(db, notifications)], [Profiles, new Profiles(db)],
        [Offerings, new Offerings(db, flags)],
        [Operations, new Operations(db, services, notifications, flags)],
        [Bases, new Bases(db, documents)],
        ...(Saved ? [[Saved, new Saved(db, flags, catalogue)]] : []),
    ];
    const mod = await Test.createTestingModule({
        imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
        controllers: [
            get('auth/auth.controller', 'AuthController'),
            get('users/users.controller', 'UsersController'),
            get('dealers/dealers.controller', 'DealersController'),
            get('partner-agreement/partner-agreement.controller', 'PartnerAgreementController'),
            get('services/marketplace-catalogue.controller', 'MarketplaceCatalogueController'),
            ...(Saved ? [get('services/marketplace-saved-providers.controller', 'MarketplaceSavedProvidersController')] : []),
            get('services/service-customer-permissions.controller', 'ServiceCustomerPermissionsController'),
            get('services/services.controller', 'ServicesController'),
            get('services/marketplace-offerings.controller', 'MarketplaceOfferingsController'),
            get('services/service-operations.controller', 'ServiceOperationsController'),
            get('services/trade-team.controller', 'TradeTeamController'),
            get('profiles/profiles.controller', 'ProfilesController'),
        ],
        providers: providers.map(([provide, useValue]) => ({ provide, useValue })),
    }).compile();
    const app = mod.createNestApplication({ logger: false });
    const store = new session.MemoryStore();
    app.enableCors({ origin: ORIGINS, credentials: true, methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'] });
    app.use(responseStatusDiagnostics);
    app.use(express.json({ limit: '64kb' }));
    app.use(session({ store, secret: randomBytes(32).toString('hex'), name: 'sid',
        resave: false, saveUninitialized: false, cookie: { httpOnly: true, sameSite: 'lax', secure: false, maxAge: 3600000 } }));
    app.use((request, response, next) => {
        response.setHeader('Cache-Control', 'no-store');
        if (request.method === 'GET' && request.path === '/health')
            return response.json({ status: 'ok', scope: 'isolated normal-app QA', paymentsEnabled: false });
        if (!routeAllowed(request.method, request.path, settings))
            return response.status(403).json({ message: 'This operation is outside the isolated normal-app QA scope.' });
        next();
    });
    app.use(identityBoundary(auth, db, identities, settings));
    app.use(workspace);
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true,
        transformOptions: { enableImplicitConversion: true } }));
    return {
        app, suppressed,
        clearSessions: () => new Promise((resolve, reject) => store.clear(error => error ? reject(error) : resolve())),
    };
}

async function main() {
    const settings = configuration();
    // Process-local settings only. No configuration file, public deployment or agreement ledger is changed.
    process.env.DATABASE_URL = settings.databaseUrl;
    process.env.DIRECT_URL = settings.databaseUrl;
    process.env.PARTNER_AGREEMENT_ENFORCE = 'false';
    process.env.PARTNER_AGREEMENT_LEGAL_REVIEW_COMPLETE = 'false';
    req('reflect-metadata');
    const { PrismaService } = require(path.join(backend, 'dist/prisma/prisma.service'));
    const db = new PrismaService();
    let host;
    try {
        await db.$connect();
        const identities = await preparedIdentities(db, settings);
        host = await buildApplication(db, settings, identities);
        await host.app.listen(PORT, '127.0.0.1');
        console.log(JSON.stringify({
            ready: true, port: PORT, database: DATABASE, allowlistedAccounts: identities.size,
            authentication: 'Normal app Supabase login and real session/profile/workspace controllers',
            paymentsEnabled: false, staffExecutionEnabled: settings.staff,
            gbPostcodeLookups: settings.gbPostcodeLookups,
            customerChargePreview: settings.customerChargePreview,
            routing: settings.fixtureRoutes ? 'synthetic fixture only' : 'disabled',
            eligibility: 'Separately prepared local fixtures; no production eligibility claim',
        }));
        await new Promise(resolve => {
            const timer = setTimeout(resolve, 45 * 60 * 1000);
            const stop = () => { clearTimeout(timer); resolve(); };
            process.once('SIGINT', stop); process.once('SIGTERM', stop);
        });
    } finally {
        if (host) { await host.app.close(); await host.clearSessions(); }
        await db.$disconnect();
    }
}

module.exports = { qaFlags, publicProfileScope, publicProfileReadAllowed, responseStatusDiagnostics, identityBoundary, configuration, preparedIdentities, authorizeRequest, routeAllowed, identityDatabase, buildApplication, DATABASE, PROJECT };
if (require.main === module) main().catch(() => {
    // Never log tokens, request bodies, DB URLs or third-party error traces.
    console.error('Normal-app QA host refused to start or stopped; verify opt-in, exact disposable database, public project configuration and prepared identities.');
    process.exitCode = 1;
});
