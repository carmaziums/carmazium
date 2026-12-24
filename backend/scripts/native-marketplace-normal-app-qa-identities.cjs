// Explicit one-off identity preflight for isolated normal-app QA.
// Creates only temporary ordinary Supabase login sessions, then signs each out locally.
// Never writes to a real application profile or stores access/refresh tokens.
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { configuration } = require('./native-marketplace-normal-app-qa-host.cjs');
const backend = path.resolve(__dirname, '..');
const repo = path.resolve(backend, '..');
const req = createRequire(path.join(backend, 'package.json'));
const allowedEmails = Object.freeze(['afaqiftikhar@gmail.com', 'afaq_a1@yahoo.com']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function credentialAccounts(value) {
    if (!value || !Array.isArray(value.accounts) || value.accounts.length !== 2)
        throw Error('Exactly two authorised existing-account credentials are required');
    return allowedEmails.map(email => {
        const found = value.accounts.filter(row => row?.email === email);
        if (found.length !== 1 || typeof found[0].password !== 'string' || !found[0].password)
            throw Error('Exactly two authorised existing-account credentials are required');
        return { email, password: found[0].password };
    });
}

function outsideRepository(file) {
    if (!file || !path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.json')
        throw Error('An explicit private JSON path outside the repository is required');
    const relative = path.relative(repo, path.resolve(file));
    if (relative === '' || (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)))
        throw Error('An explicit private JSON path outside the repository is required');
    return path.resolve(file);
}

async function preflightIdentities(createClient, accounts, settings) {
    const rows = [];
    for (const account of credentialAccounts({ accounts })) {
        const client = createClient(settings.project, settings.anon, {
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        });
        let signedIn = false;
        try {
            const { data, error } = await client.auth.signInWithPassword(account);
            account.password = '';
            signedIn = Boolean(data?.session);
            if (error || !data?.session || !data.user?.email_confirmed_at ||
                !uuid.test(data.user.id) || data.user.email?.toLowerCase() !== account.email)
                throw Error('Authorised identity preflight failed');
            rows.push({ id: data.user.id, email: account.email, role: 'DEALER' });
        } catch {
            throw Error('Authorised identity preflight failed');
        } finally {
            account.password = '';
            if (signedIn) {
                let failed = false;
                try { failed = Boolean((await client.auth.signOut({ scope: 'local' }))?.error); }
                catch { failed = true; }
                if (failed) throw Error('Temporary preflight session local sign-out failed');
            }
        }
    }
    return { scope: 'Actual Supabase UUID/email only; all local roles and business eligibility are synthetic QA fixtures',
        identities: rows, temporarySessionsSignedOut: true };
}

async function main() {
    if (process.env.TRADE_NATIVE_NORMAL_APP_IDENTITY_PREFLIGHT !== '1')
        throw Error('Explicit identity preflight opt-in required');
    const input = outsideRepository(process.env.TRADE_NATIVE_NORMAL_APP_CREDENTIAL_FILE);
    const output = outsideRepository(process.env.TRADE_NATIVE_NORMAL_APP_IDENTITY_FILE);
    if (input === output || fs.existsSync(output)) throw Error('A new distinct identity output file is required');
    const publicEnv = JSON.parse(fs.readFileSync(path.join(repo, 'carmazium app/carmazium app/eas.json'), 'utf8')).build.development.env;
    const settings = configuration({
        TRADE_NATIVE_NORMAL_APP_QA: '1',
        DATABASE_URL: process.env.DATABASE_URL,
        SUPABASE_URL: publicEnv.EXPO_PUBLIC_SUPABASE_URL,
        SUPABASE_ANON_KEY: publicEnv.EXPO_PUBLIC_SUPABASE_ANON_KEY,
        TRADE_NATIVE_NORMAL_APP_EMAILS: allowedEmails.join(','),
    });
    const accounts = credentialAccounts(JSON.parse(fs.readFileSync(input, 'utf8')));
    const { createClient } = req('@supabase/supabase-js');
    const result = await preflightIdentities(createClient, accounts, settings);
    fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ identityPreflightComplete: true, count: result.identities.length,
        temporarySessionsSignedOut: true, productionProfilesChanged: false, tokensPersisted: false }));
}
module.exports = { allowedEmails, credentialAccounts, outsideRepository, preflightIdentities };
if (require.main === module) main().catch(error => {
    // Never print upstream errors, response bodies, credentials or tokens.
    console.error('Normal-app identity preflight failed safely: ' + (
        ['Explicit identity preflight opt-in required', 'Temporary preflight session local sign-out failed',
         'An explicit private JSON path outside the repository is required',
         'A new distinct identity output file is required', 'Authorised identity preflight failed',
         'Exactly two authorised existing-account credentials are required'].includes(error.message)
            ? error.message : 'Configuration or preparation unavailable'));
    process.exitCode = 1;
});
