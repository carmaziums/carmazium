// Separate, explicitly labelled fixture preparation for the exact fresh normal-app QA DB.
// The real host never creates/promotes identities. This script writes only disposable local rows.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const { configuration, DATABASE } = require('./native-marketplace-normal-app-qa-host.cjs');
const { allowedEmails, outsideRepository } = require('./native-marketplace-normal-app-qa-identities.cjs');
const backend = path.resolve(__dirname, '..');
const repo = path.resolve(backend, '..');
const req = createRequire(path.join(backend, 'package.json'));
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const scope = 'Synthetic local normal-app QA business, roles, membership, eligibility, prices and availability; real Supabase UUID/email only';

function verifiedIdentities(value) {
    if (value?.temporarySessionsSignedOut !== true || !Array.isArray(value.identities) || value.identities.length !== 2)
        throw Error('Completed authorised identity preflight required');
    const rows = allowedEmails.map(email => {
        const matches = value.identities.filter(row => row?.email === email && uuid.test(row.id) && row.role === 'DEALER');
        if (matches.length !== 1) throw Error('Completed authorised identity preflight required');
        return { id: matches[0].id, email, role: 'DEALER' };
    });
    if (rows[0].id === rows[1].id) throw Error('Distinct verified identities required');
    return rows;
}

function offering(category, supplier = false) {
    if (!['delivery', 'collection', 'recovery', 'inspection'].includes(category))
        throw Error('Known service category required');
    const inspection = category === 'inspection';
    const pricing = {
        version: 'synthetic-normal-app-qa-20261205',
        model: inspection ? { kind: 'FIXED', pricePence: supplier ? 14000 : 15000 } :
            { kind: 'MILEAGE', pencePerMile: (supplier ? 100 : 125) + (category === 'recovery' ? 50 : 0) },
        billableLegs: inspection ? [] : ['COLLECTION_TO_DESTINATION'],
        basePence: 0, minimumPence: inspection ? 0 : 5000, discountTiming: 'BEFORE_MINIMUM',
        charges: [], discounts: [], tax: { mode: 'NONE' },
    };
    return {
        schemaVersion: 1, title: 'Synthetic QA ' + category, description: 'Isolated QA fixture; no real service is offered.',
        vehicleTypes: ['CAR'], collectionCoverage: { kind: 'UK_NATIONWIDE' },
        destinationCoverage: inspection ? null : { kind: 'UK_NATIONWIDE' },
        pricing: inspection ? null : pricing,
        inspectionPackages: inspection ? [{ id: 'synthetic-inspection', name: 'Synthetic QA inspection',
            description: 'Local test package', includedChecks: ['Synthetic brake check'], durationMinutes: 60,
            vehicleTypes: ['CAR'], pricing }] : [],
        availability: { timeZone: 'Europe/London',
            weekly: Array.from({ length: 7 }, (_, day) => ({ day, startMinute: 540, endMinute: 1020, capacity: 12 })),
            unavailableDates: [], bookingMode: 'PROVIDER_CONFIRMED' },
    };
}

async function seedFixtures(db, identities) {
    const actors = verifiedIdentities({ temporarySessionsSignedOut: true, identities });
    return db.$transaction(async tx => {
        const [{ name }] = await tx.$queryRawUnsafe('SELECT current_database() AS name');
        if (name !== DATABASE || await tx.user.count() !== 0)
            throw Error('An empty exact disposable database is required; retained identities must be preserved');
        const users = [];
        for (const [index, actor] of actors.entries()) users.push(await tx.user.create({ data: {
            ...actor, passwordHash: 'SYNTHETIC_QA_NO_PASSWORD_LOGIN', isEmailVerified: true,
            firstName: 'Synthetic', lastName: index === 0 ? 'QA Owner' : 'QA Staff',
            phone: index === 0 ? '07700900001' : '07700900002', location: 'Birmingham', postcode: 'B19 1ES',
            preferences: { normalAppQaFixture: true },
        } }));
        const supplier = await tx.user.create({ data: { id: randomUUID(),
            email: 'normal-app-supplier-20261205@invalid.example', passwordHash: 'SYNTHETIC_QA_NO_PASSWORD_LOGIN',
            role: 'DEALER', isEmailVerified: true, firstName: 'Synthetic', lastName: 'QA Supplier',
            location: 'Birmingham', postcode: 'B19 1ES' } });
        const businesses = [];
        const revisions = [];
        for (const [index, user] of [users[0], supplier].entries()) {
            const companyName = index === 0 ? 'Synthetic normal-app QA business' : 'Synthetic normal-app QA supplier';
            const business = await tx.dealerProfile.create({ data: { userId: user.id, companyName,
                vatNumber: 'SYNTHETIC-' + randomUUID(), isVerified: true,
                businessAddress: 'Synthetic QA address B19 1ES', deliveryServicesEnabled: true, inspectionServicesEnabled: true } });
            businesses.push(business);
            await tx.dealerKyc.create({ data: { dealerProfileId: business.id, status: 'APPROVED', companyHouseName: companyName,
                representativeName: 'Synthetic QA representative', representativePosition: 'Synthetic QA owner',
                vatNumber: business.vatNumber, companyRegistrationNumber: 'SYNTHETIC-QA', personOfSignificantControl: 'Synthetic',
                directorName: 'Synthetic', businessWebsite: 'https://example.invalid', businessRegisteredAddress: 'Synthetic QA address' } });
            const profile = await tx.contractorProfile.create({ data: { userId: user.id, businessName: companyName,
                serviceTypes: [], certifications: [], serviceArea: 'Synthetic QA B19' } });
            for (const serviceType of ['DELIVERY', 'INSPECTION']) {
                const capability = await tx.contractorCapability.create({ data: { contractorId: profile.id, serviceType,
                    status: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now() + 7 * 86400000) } });
                for (const category of serviceType === 'DELIVERY' ? ['delivery', 'collection', 'recovery'] : ['inspection']) {
                    const revision = await tx.serviceOfferingRevision.create({ data: { capabilityId: capability.id, category,
                        revision: 1, configuration: offering(category, index === 1), createdById: user.id } });
                    await tx.serviceOfferingPublication.create({ data: { revisionId: revision.id, actorUserId: user.id, action: 'PUBLISH' } });
                    revisions.push({ id: revision.id, category, businessId: business.id });
                }
            }
        }
        const staff = await tx.dealerStaff.create({ data: { userId: users[1].id, dealerProfileId: businesses[0].id,
            role: 'SALES_AGENT', isActive: true } });
        // Deliberately no service_customer_permissions row: the owner must grant access in the app.
        return { scope, users: users.map(user => ({ id: user.id, email: user.email, role: user.role })),
            supplierUserId: supplier.id, businessId: businesses[0].id, supplierBusinessId: businesses[1].id,
            staffId: staff.id, initialBookGrant: false, initialPayGrant: false, revisions,
            livePaymentsEnabled: false, payoutReadinessClaimed: false };
    }, { timeout: 30000 });
}

async function main() {
    if (process.env.TRADE_NATIVE_NORMAL_APP_PREPARE_FIXTURES !== '1') throw Error('Explicit synthetic fixture preparation required');
    const input = outsideRepository(process.env.TRADE_NATIVE_NORMAL_APP_IDENTITY_FILE);
    const output = outsideRepository(process.env.TRADE_NATIVE_NORMAL_APP_FIXTURE_FILE);
    if (input === output || fs.existsSync(output)) throw Error('New separate fixture evidence path required');
    const publicEnv = JSON.parse(fs.readFileSync(path.join(repo, 'carmazium app/carmazium app/eas.json'), 'utf8')).build.development.env;
    const settings = configuration({ TRADE_NATIVE_NORMAL_APP_QA: '1', DATABASE_URL: process.env.DATABASE_URL,
        SUPABASE_URL: publicEnv.EXPO_PUBLIC_SUPABASE_URL, SUPABASE_ANON_KEY: publicEnv.EXPO_PUBLIC_SUPABASE_ANON_KEY,
        TRADE_NATIVE_NORMAL_APP_EMAILS: allowedEmails.join(',') });
    const identities = verifiedIdentities(JSON.parse(fs.readFileSync(input, 'utf8')));
    const { PrismaClient } = req('@prisma/client');
    const db = new PrismaClient({ datasources: { db: { url: settings.databaseUrl } } });
    try {
        const result = await seedFixtures(db, identities);
        fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
        console.log(JSON.stringify({ fixturesPrepared: true, database: DATABASE, realIdentities: 2, syntheticSupplier: 1,
            businesses: 2, serviceCategories: 4, publishedOffers: result.revisions.length,
            initialBookGrant: false, initialPayGrant: false, scope }));
    } finally { await db.$disconnect(); }
}
module.exports = { verifiedIdentities, offering, seedFixtures };
if (require.main === module) main().catch(() => {
    console.error('Normal-app fixture preparation failed safely; inspect the isolated schema and explicit preflight inputs.');
    process.exitCode = 1;
});
