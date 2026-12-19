import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';
import { SELF_DELETED_PASSWORD_MARKER } from './account-deletion';

const { Client } = require('pg');
const integration = process.env.ACCOUNT_DELETION_POSTGRES_TEST === '1' ? describe : describe.skip;

// Explicit opt-in and a loopback-only synthetic database are both mandatory.
// No Supabase client, customer files, or live identity is used by this suite.
integration('account deletion recovery against disposable PostgreSQL', () => {
    let db: PrismaService;
    let otherDb: PrismaService;
    let sql: any;
    const fixtureIds: string[] = [];

    const service = (database = db) => new UsersService(database, {} as any, { get: () => undefined } as any);

    async function fixture(phase = 'DATABASE', alreadyDeleted = false) {
        const id = randomUUID();
        fixtureIds.push(id);
        await db.user.create({ data: {
            id, email: `deletion-${id}@example.invalid`, passwordHash: 'synthetic-only',
            firstName: 'Synthetic', lastName: 'Fixture',
            ...(alreadyDeleted ? { deletedAt: new Date(), passwordHash: SELF_DELETED_PASSWORD_MARKER } : {}),
        } });
        await db.accountDeletionRequest.create({ data: { userId: id, phase } });
        const notification = await db.notification.create({ data: {
            userId: id, type: 'SYNTHETIC_TEST', title: 'Synthetic deletion fixture', message: 'Transient test record',
        } });
        return { id, notificationId: notification.id };
    }

    async function asClientRole(role: 'anon' | 'authenticated', query: string, grantForRls = false) {
        await sql.query('BEGIN');
        try {
            if (grantForRls) await sql.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON account_deletion_requests TO ${role}`);
            await sql.query(`SET LOCAL ROLE ${role}`);
            return await sql.query(query);
        } finally {
            // Temporary grants and SET ROLE never escape the test transaction.
            await sql.query('ROLLBACK');
        }
    }

    beforeAll(async () => {
        const url = new URL(process.env.DATABASE_URL || '');
        if (!['postgresql:', 'postgres:'].includes(url.protocol)
            || url.hostname !== '127.0.0.1'
            || !['/carmazium_damage_qa', '/carmazium_deletion_recovery_qa'].includes(url.pathname)) {
            throw new Error('Account deletion integration tests require an explicit disposable loopback database');
        }
        db = new PrismaService();
        otherDb = new PrismaService();
        sql = new Client({ connectionString: url.toString() });
        await sql.connect();
        for (const role of ['anon', 'authenticated']) {
            await sql.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role}; END IF; END $$`);
        }
        // db push prepares the other application tables. Recreate this newly
        // added table using the exact migration, including SQL-only checks/RLS.
        await sql.query('DROP TABLE IF EXISTS account_deletion_requests');
        await sql.query(readFileSync(join(__dirname, '../../prisma/migrations/20261218183000_account_deletion_recovery/migration.sql'), 'utf8'));
    }, 30_000);

    afterAll(async () => {
        if (db) {
            await db.accountDeletionRequest.deleteMany({ where: { userId: { in: fixtureIds } } });
            await db.notification.deleteMany({ where: { userId: { in: fixtureIds } } });
            await db.user.deleteMany({ where: { id: { in: fixtureIds } } });
            await db.$disconnect();
        }
        if (otherDb) await otherDb.$disconnect();
        if (sql) await sql.end();
    });

    it('applies the actual migration with a durable independent row and enforced state invariants', async () => {
        const id = randomUUID();
        fixtureIds.push(id);
        const row = await db.accountDeletionRequest.create({ data: { userId: id } });
        expect(row).toMatchObject({ phase: 'STORAGE', attempts: 0, claimToken: null, leaseUntil: null, completedAt: null });
        const metadata = await sql.query(`SELECT relrowsecurity,
            (SELECT count(*)::int FROM pg_constraint WHERE conrelid = c.oid AND contype = 'f') AS foreign_keys,
            (SELECT count(*)::int FROM pg_policy WHERE polrelid = c.oid) AS policies
            FROM pg_class c WHERE c.oid = 'account_deletion_requests'::regclass`);
        expect(metadata.rows[0]).toEqual({ relrowsecurity: true, foreign_keys: 0, policies: 0 });
        await expect(sql.query('INSERT INTO account_deletion_requests ("userId") VALUES ($1)', [id]))
            .rejects.toMatchObject({ code: '23505' });
        for (const assignment of [
            "phase = 'INVALID'", 'attempts = -1', "phase = 'COMPLETED'",
            '"completedAt" = NOW()', '"claimToken" = \'orphan-claim\'', '"leaseUntil" = NOW()',
        ]) {
            await expect(sql.query(`UPDATE account_deletion_requests SET ${assignment} WHERE "userId" = $1`, [id]))
                .rejects.toMatchObject({ code: '23514' });
        }
    });

    it('revokes client SELECT, INSERT, UPDATE and DELETE privileges', async () => {
        for (const role of ['anon', 'authenticated'] as const) {
            for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
                const result = await sql.query("SELECT has_table_privilege($1, 'account_deletion_requests', $2) AS permitted", [role, privilege]);
                expect(result.rows[0].permitted).toBe(false);
            }
            for (const query of [
                'SELECT * FROM account_deletion_requests',
                "INSERT INTO account_deletion_requests (\"userId\") VALUES ('untrusted-client')",
                'UPDATE account_deletion_requests SET attempts = attempts + 1',
                'DELETE FROM account_deletion_requests',
            ]) {
                await expect(asClientRole(role, query)).rejects.toMatchObject({ code: '42501' });
            }
        }
    });

    it('has no client RLS access even if table privileges are accidentally granted', async () => {
        for (const role of ['anon', 'authenticated'] as const) {
            expect((await asClientRole(role, 'SELECT * FROM account_deletion_requests', true)).rows).toEqual([]);
            expect((await asClientRole(role, 'UPDATE account_deletion_requests SET attempts = attempts + 1 RETURNING *', true)).rowCount).toBe(0);
            expect((await asClientRole(role, 'DELETE FROM account_deletion_requests RETURNING *', true)).rowCount).toBe(0);
            await expect(asClientRole(role,
                "INSERT INTO account_deletion_requests (\"userId\") VALUES ('untrusted-client')", true))
                .rejects.toMatchObject({ code: '42501' });
        }
    });

    it('allows one concurrent claim, respects due/lease times, and fences the reclaimed token', async () => {
        const { id } = await fixture('STORAGE');
        const workers = [service(), service(otherDb)] as any[];
        const tokens = Array.from({ length: 16 }, () => randomUUID());
        const claims = await Promise.all(tokens.map((token, i) => workers[i % 2].claimDeletionRequest(id, token)));
        expect(claims.filter(Boolean)).toHaveLength(1);
        const winner = tokens[claims.findIndex(Boolean)];
        expect(await db.accountDeletionRequest.findUniqueOrThrow({ where: { userId: id } }))
            .toMatchObject({ claimToken: winner, attempts: 1 });
        expect(await workers[1].claimDeletionRequest(id, randomUUID())).toBeUndefined();

        await db.accountDeletionRequest.update({ where: { userId: id }, data: {
            leaseUntil: new Date(Date.now() - 60_000), nextAttemptAt: new Date(Date.now() + 60_000),
        } });
        expect(await workers[1].claimDeletionRequest(id, randomUUID())).toBeUndefined();
        await db.accountDeletionRequest.update({ where: { userId: id }, data: { nextAttemptAt: new Date(Date.now() - 60_000) } });
        const replacement = randomUUID();
        expect(await workers[1].claimDeletionRequest(id, replacement)).toMatchObject({ claimToken: replacement, attempts: 2 });
        await expect(workers[0].checkpointDeletion(id, winner, 'AUTH')).rejects.toThrow('claim is no longer current');
        await workers[1].checkpointDeletion(id, replacement, 'AUTH');
        expect(await db.accountDeletionRequest.findUniqueOrThrow({ where: { userId: id } }))
            .toMatchObject({ claimToken: replacement, phase: 'AUTH', attempts: 2 });
    });

    it('rejects a stale final-cleanup token before erasing application records', async () => {
        const { id, notificationId } = await fixture();
        const currentToken = randomUUID();
        const worker = service() as any;
        await worker.claimDeletionRequest(id, currentToken);
        await expect(worker.eraseAccountDatabase(id, randomUUID())).rejects.toThrow('claim is no longer current');
        expect(await db.notification.findUnique({ where: { id: notificationId } })).not.toBeNull();
        expect(await db.user.findUniqueOrThrow({ where: { id } })).toMatchObject({ firstName: 'Synthetic', deletedAt: null });
        expect(await db.accountDeletionRequest.findUniqueOrThrow({ where: { userId: id } }))
            .toMatchObject({ phase: 'DATABASE', claimToken: currentToken, completedAt: null });
    });

    it('Apple grants bind to linked identities and remain retryable after identity removal', async () => {
        const { AppleGrants } = await import('../auth/apple-grants');
        const original = process.env;
        const { id } = await fixture();
        const grants = new AppleGrants(db);
        const originalFetch = global.fetch;
        const subject = randomUUID();
        const token = 'synthetic-apple-grant';
        try {
            process.env = { ...original, APPLE_OAUTH_CLIENT_ID: 'synthetic', APPLE_OAUTH_CLIENT_SECRET: 'fixture',
                APPLE_GRANT_KEY_B64: require('node:crypto').randomBytes(32).toString('base64') };
            await sql.query('CREATE SCHEMA IF NOT EXISTS auth');
            const existing = (await sql.query("SELECT to_regclass('auth.identities') IS NOT NULL AS present")).rows[0].present;
            if (existing) {
                await sql.query('ALTER TABLE auth.identities ADD COLUMN IF NOT EXISTS provider_id text');
                await sql.query('INSERT INTO auth.users(id,created_at) VALUES ($1,now())',[id]);
            } else {
                await sql.query('CREATE TABLE auth.identities (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider text, provider_id text, user_id uuid)');
            }
            await sql.query(readFileSync(join(__dirname, '../../prisma/manual-migrations/20261219_apple_grants.sql'), 'utf8'));
            await db.accountDeletionRequest.delete({ where: { userId: id } });
            const claims = { aud: 'synthetic', sub: subject, iss: 'https://appleid.apple.com', exp: 4102444800 };
            const send = jest.fn().mockImplementation(async () => new Response(JSON.stringify({
                id_token: 'header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.signature',
            })));
            global.fetch = send;
            await expect(grants.remember(id, token)).rejects.toThrow();
            await sql.query("INSERT INTO auth.identities(provider,provider_id,user_id) VALUES ('apple',$1,$2)", [subject,id]);
            await grants.remember(id, token);
            await grants.recover();
            expect(send).toHaveBeenCalledTimes(2);
            await sql.query('DELETE FROM auth.identities WHERE user_id=$1', [id]);
            await db.accountDeletionRequest.create({ data: { userId: id, phase: 'DATABASE' } });
            expect((await service().resumeAccountDeletion(id))?.success).toBe(true);
            send.mockResolvedValueOnce(new Response(null,{ status: 503 }));
            await grants.recover();
            const pending = await sql.query('SELECT attempts, sealed FROM carmazium_private.apple_grants WHERE user_id=$1',[id]);
            expect(pending.rows[0].attempts).toBe(1);
            expect(pending.rows[0].sealed).not.toContain(token);
            await sql.query('UPDATE carmazium_private.apple_grants SET retry_at=now() WHERE user_id=$1',[id]);
            send.mockResolvedValueOnce(new Response(null,{ status: 200 }));
            await Promise.all([grants.recover(), grants.recover()]);
            expect(send).toHaveBeenCalledTimes(4);
            expect((await sql.query('SELECT 1 FROM carmazium_private.apple_grants WHERE user_id=$1',[id])).rowCount).toBe(0);
        } finally {
            global.fetch = originalFetch;
            process.env = original;
            await sql.query('DELETE FROM auth.identities WHERE user_id=$1', [id]);
        }
    });

    it('erases only unheld text by the deleting author, keeping the other participant and dispute evidence', async () => {
        const owner = await fixture('DATABASE', true);
        const peer = await fixture();
        const rooms: string[] = [];
        try {
            for (const context of ['SUPPORT', 'DISPUTE'] as const) {
                const room = await db.chatRoom.create({ data: {
                    initiatorId: owner.id, participantId: peer.id, context, conversationKey: randomUUID(),
                } });
                rooms.push(room.id);
                await db.message.createMany({ data: [owner.id, peer.id].map(senderId => ({
                    chatRoomId: room.id, senderId, content: 'Synthetic original', clientMessageId: randomUUID(),
                })) });
            }
            expect((await service().resumeAccountDeletion(owner.id))?.success).toBe(true);
            const messages = await db.message.findMany({ where: { chatRoomId: { in: rooms } } });
            expect(messages).toHaveLength(4);
            for (const msg of messages) {
                const erase = msg.senderId === owner.id && msg.chatRoomId === rooms[0];
                expect(msg.content).toBe(erase ? '[Message removed]' : 'Synthetic original');
                expect(msg.clientMessageId === null).toBe(erase);
            }
        } finally {
            await db.message.deleteMany({ where: { chatRoomId: { in: rooms } } });
            await db.chatRoom.deleteMany({ where: { id: { in: rooms } } });
        }
    });

    it('lets competing real workers complete the database phase once without Auth access', async () => {
        const { id, notificationId } = await fixture('DATABASE', true);
        const results = await Promise.all([service().resumeAccountDeletion(id), service(otherDb).resumeAccountDeletion(id)]);
        expect(results.some(result => result?.success === true)).toBe(true);
        const request = await db.accountDeletionRequest.findUniqueOrThrow({ where: { userId: id } });
        expect(request).toMatchObject({ phase: 'COMPLETED', attempts: 1, claimToken: null, leaseUntil: null });
        expect(request.completedAt).not.toBeNull();
        expect(await db.notification.findUnique({ where: { id: notificationId } })).toBeNull();
        expect(await db.user.findUniqueOrThrow({ where: { id } })).toMatchObject({
            email: `deleted-${id}@deleted.carmazium.com`, passwordHash: SELF_DELETED_PASSWORD_MARKER, firstName: 'Deleted',
        });
        await expect(service().resumeAccountDeletion(id)).resolves.toMatchObject({ success: true, deletedAt: request.completedAt });
        expect((await db.accountDeletionRequest.findUniqueOrThrow({ where: { userId: id } })).attempts).toBe(1);
    });

    it('rolls back cleanup with its completion marker, then resumes after failure without reauthentication', async () => {
        const { id, notificationId } = await fixture('DATABASE', true);
        const suffix = id.replace(/-/g, '');
        const trigger = `deletion_recovery_test_${suffix}`;
        const fn = `deletion_recovery_test_fail_${suffix}`;
        // A real PostgreSQL failure late in cleanup proves that earlier deletes
        // and the completion marker share one transaction, rather than a mock.
        await sql.query(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic cleanup failure'; END $$`);
        await sql.query(`CREATE TRIGGER ${trigger} BEFORE UPDATE ON users FOR EACH ROW WHEN (NEW.id = '${id}') EXECUTE FUNCTION ${fn}()`);
        try {
            await expect(service().resumeAccountDeletion(id)).rejects.toThrow();
            const failed = await db.accountDeletionRequest.findUniqueOrThrow({ where: { userId: id } });
            expect(failed).toMatchObject({ phase: 'DATABASE', attempts: 1, completedAt: null,
                claimToken: null, leaseUntil: null, lastFailureCode: 'DATABASE' });
            expect(failed.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
            expect(await db.notification.findUnique({ where: { id: notificationId } })).not.toBeNull();
        } finally {
            await sql.query(`DROP TRIGGER IF EXISTS ${trigger} ON users`);
            await sql.query(`DROP FUNCTION IF EXISTS ${fn}()`);
        }
        await db.accountDeletionRequest.update({ where: { userId: id }, data: { nextAttemptAt: new Date(Date.now() - 60_000) } });
        await expect(service(otherDb).resumeAccountDeletion(id)).resolves.toMatchObject({ success: true });
        expect(await db.accountDeletionRequest.findUniqueOrThrow({ where: { userId: id } }))
            .toMatchObject({ phase: 'COMPLETED', attempts: 2, lastFailureCode: null, claimToken: null });
        expect(await db.notification.findUnique({ where: { id: notificationId } })).toBeNull();
    });
});
