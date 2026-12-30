// Disposable in-memory PostgreSQL checks. Never reads database credentials or
// connects to a project. Install @electric-sql/pglite@0.3.14 in a test-only
// directory and set CARMAZIUM_PGLITE_MODULE to that package directory if needed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { PGlite } = require(process.env.CARMAZIUM_PGLITE_MODULE || '@electric-sql/pglite');

const owner = '11111111-1111-4111-8111-111111111111';
const recovered = '22222222-2222-4222-8222-222222222222';
const ordinary = '33333333-3333-4333-8333-333333333333';
const pending = '55555555-5555-4555-8555-555555555555';
const migration = readFileSync(resolve(__dirname, '../../supabase/migrations/20261230161422_protected_owner_admin.sql'), 'utf8');

test('protected owner database boundaries', async t => {
    const db = new PGlite();
    try {
        await db.exec(`
            CREATE ROLE anon;
            CREATE ROLE authenticated;
            CREATE ROLE service_role BYPASSRLS;
            CREATE ROLE supabase_auth_admin;
            CREATE SCHEMA auth;
            CREATE TABLE auth.users (
                id uuid PRIMARY KEY, email text, encrypted_password text,
                email_confirmed_at timestamptz, banned_until timestamptz, deleted_at timestamptz
            );
            CREATE TABLE auth.sessions (id text PRIMARY KEY, user_id uuid);
            CREATE TABLE public.deletion_effects (user_id text);
            CREATE FUNCTION public.record_auth_deletion_effect() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN INSERT INTO public.deletion_effects(user_id) VALUES (OLD.id::text); RETURN OLD; END;
            $$;
            CREATE TRIGGER fixture_auth_after_delete AFTER DELETE ON auth.users
                FOR EACH ROW EXECUTE FUNCTION public.record_auth_deletion_effect();
            CREATE TABLE public.users (
                id text PRIMARY KEY, role text NOT NULL, email text,
                "deletedAt" timestamptz, "passwordHash" text,
                "loginAttempts" integer DEFAULT 0, "lockoutUntil" timestamptz
            );
            CREATE TABLE public.account_deletion_requests (
                "userId" text PRIMARY KEY, phase text NOT NULL DEFAULT 'STORAGE',
                "completedAt" timestamptz, "updatedAt" timestamptz DEFAULT now()
            );
            GRANT USAGE ON SCHEMA auth, public TO supabase_auth_admin;
            GRANT SELECT, UPDATE, DELETE ON auth.users TO supabase_auth_admin;
            GRANT SELECT, UPDATE, DELETE ON public.users TO supabase_auth_admin;
        `);
        for (const id of [owner, recovered, ordinary, pending]) {
            await db.query('INSERT INTO auth.users(id,email) VALUES ($1,$2)', [id, `${id}@example.invalid`]);
            await db.query('INSERT INTO public.users(id,role,"passwordHash") VALUES ($1,$2,$3)', [id, id === ordinary ? 'BUYER' : 'ADMIN', 'SUPABASE_EXTERNAL_AUTH']);
        }
        await db.query('INSERT INTO public.account_deletion_requests("userId",phase,"completedAt") VALUES ($1,$2,$3)', [recovered, 'COMPLETED', '2026-12-29T12:00:00Z']);
        await db.query('INSERT INTO public.account_deletion_requests("userId") VALUES ($1)', [pending]);
        await db.exec(migration);
        for (const id of [owner, recovered, pending]) {
            await db.query('INSERT INTO carmazium_security.protected_admin_accounts(user_id,reason) VALUES ($1,$2)', [id, 'Disposable test fixture']);
        }
        const forbidden = async (name, query, params = []) => {
            await t.test(name, async () => {
                await assert.rejects(db.query(query, params), error => error.code === '23514');
            });
        };

        await forbidden('rejects hard Auth identity deletion', 'DELETE FROM auth.users WHERE id=$1', [owner]);
        await forbidden('rejects Auth soft deletion', 'UPDATE auth.users SET deleted_at=now() WHERE id=$1', [owner]);
        await forbidden('rejects explicit Auth ban', "UPDATE auth.users SET banned_until=now()+interval '1 day' WHERE id=$1", [owner]);
        await forbidden('rejects Auth identity replacement', 'UPDATE auth.users SET id=$2 WHERE id=$1', [owner, '44444444-4444-4444-8444-444444444444']);
        await forbidden('rejects application-row deletion', 'DELETE FROM public.users WHERE id=$1', [owner]);
        await forbidden('rejects application soft deletion', 'UPDATE public.users SET "deletedAt"=now() WHERE id=$1', [owner]);
        await forbidden('rejects administrator demotion', "UPDATE public.users SET role='BUYER' WHERE id=$1", [owner]);
        await forbidden('rejects erasure marker', "UPDATE public.users SET \"passwordHash\"='ACCOUNT_DELETED' WHERE id=$1", [owner]);
        await forbidden('rejects application identity replacement', 'UPDATE public.users SET id=$2 WHERE id=$1', [owner, '44444444-4444-4444-8444-444444444444']);
        await forbidden('rejects a new erasure request before storage cleanup', 'INSERT INTO public.account_deletion_requests("userId") VALUES ($1)', [owner]);
        await forbidden('rejects a forged completed erasure request', "INSERT INTO public.account_deletion_requests(\"userId\",phase,\"completedAt\") VALUES ($1,'COMPLETED',now())", [owner]);
        await forbidden('rejects reopening a recovered account journal', "UPDATE public.account_deletion_requests SET phase='STORAGE',\"completedAt\"=NULL WHERE \"userId\"=$1", [recovered]);
        await forbidden('rejects assigning historical evidence to another owner', 'UPDATE public.account_deletion_requests SET "userId"=$2 WHERE "userId"=$1', [recovered, owner]);
        await forbidden('rejects claiming a request created before owner enrollment', 'UPDATE public.account_deletion_requests SET "updatedAt"=now() WHERE "userId"=$1', [pending]);

        await t.test('stops Auth deletion before any after-delete cleanup side effect', async () => {
            assert.equal((await db.query('SELECT count(*)::int AS count FROM public.deletion_effects WHERE user_id=$1', [owner])).rows[0].count, 0);
            assert.equal((await db.query('SELECT count(*)::int AS count FROM auth.users WHERE id=$1', [owner])).rows[0].count, 1);
        });

        await t.test('retains the existing completed historical journal unchanged', async () => {
            const before = (await db.query('SELECT * FROM public.account_deletion_requests WHERE "userId"=$1', [recovered])).rows;
            await db.query('UPDATE public.account_deletion_requests SET phase=phase WHERE "userId"=$1', [recovered]);
            assert.deepEqual((await db.query('SELECT * FROM public.account_deletion_requests WHERE "userId"=$1', [recovered])).rows, before);
        });
        await t.test('allows password rotation, email changes and email confirmation', async () => {
            await db.query('UPDATE auth.users SET email=$2,encrypted_password=$3,email_confirmed_at=now() WHERE id=$1', [owner, 'owner-updated@example.invalid', 'synthetic-test-value']);
            await db.query('UPDATE public.users SET email=$2 WHERE id=$1', [owner, 'owner-updated@example.invalid']);
            assert.equal((await db.query('SELECT email FROM auth.users WHERE id=$1', [owner])).rows[0].email, 'owner-updated@example.invalid');
        });
        await t.test('allows automatic temporary login defenses and session revocation', async () => {
            await db.query('UPDATE public.users SET "loginAttempts"=5,"lockoutUntil"=now()+interval \'15 minutes\' WHERE id=$1', [owner]);
            await db.query('INSERT INTO auth.sessions(id,user_id) VALUES ($1,$2)', ['fixture-session', owner]);
            await db.query('DELETE FROM auth.sessions WHERE user_id=$1', [owner]);
            assert.equal((await db.query('SELECT "loginAttempts" FROM public.users WHERE id=$1', [owner])).rows[0].loginAttempts, 5);
        });
        await t.test('allows ordinary-user erasure to keep working', async () => {
            await db.query('INSERT INTO public.account_deletion_requests("userId") VALUES ($1)', [ordinary]);
            await db.query('DELETE FROM auth.users WHERE id=$1', [ordinary]);
            await db.query('UPDATE public.users SET "deletedAt"=now(),"passwordHash"=$2 WHERE id=$1', [ordinary, 'ACCOUNT_DELETED']);
            await db.query('UPDATE public.account_deletion_requests SET phase=$2,"completedAt"=now() WHERE "userId"=$1', [ordinary, 'COMPLETED']);
            assert.equal((await db.query('SELECT count(*)::int AS count FROM auth.users WHERE id=$1', [ordinary])).rows[0].count, 0);
        });
        await t.test('enforces Auth guard under the real Auth service role', async () => {
            await db.exec('SET ROLE supabase_auth_admin');
            try { await assert.rejects(db.query('DELETE FROM auth.users WHERE id=$1', [owner]), e => e.code === '23514'); }
            finally { await db.exec('RESET ROLE'); }
        });
        for (const role of ['anon', 'authenticated', 'service_role', 'supabase_auth_admin']) {
            await t.test(`denies registry reads, writes and guard invocation to ${role}`, async () => {
                await db.exec(`SET ROLE ${role}`);
                try {
                    for (const sql of [
                        'SELECT * FROM carmazium_security.protected_admin_accounts',
                        "DELETE FROM carmazium_security.protected_admin_accounts WHERE user_id='11111111-1111-4111-8111-111111111111'",
                        'SELECT carmazium_security.guard_protected_auth_account()',
                    ]) await assert.rejects(db.query(sql), e => e.code === '42501');
                } finally { await db.exec('RESET ROLE'); }
            });
        }
        await t.test('keeps the owner ADMIN and all three trigger defenses enabled', async () => {
            assert.equal((await db.query('SELECT role FROM public.users WHERE id=$1', [owner])).rows[0].role, 'ADMIN');
            const rows = (await db.query("SELECT tgname,tgenabled FROM pg_trigger WHERE tgname LIKE 'protect_owner_%' ORDER BY tgname")).rows;
            assert.equal(rows.length, 3);
            assert.ok(rows.every(row => row.tgenabled === 'O'));
            const table = (await db.query("SELECT relrowsecurity FROM pg_class WHERE oid='carmazium_security.protected_admin_accounts'::regclass")).rows[0];
            assert.equal(table.relrowsecurity, true);
        });
    } finally { await db.close(); }
});
