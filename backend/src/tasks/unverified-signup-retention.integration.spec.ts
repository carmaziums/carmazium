import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';

const integration = process.env.SIGNUP_RETENTION_POSTGRES_TEST === '1' ? describe : describe.skip;
integration('Unused signup retention with disposable PostgreSQL', () => {
    let db: PrismaService;
    let ids: string[] = [];
    let profiles: string[] = [];
    beforeAll(async () => {
        if (!process.env.DATABASE_URL?.includes('@127.0.0.1:5432/carmazium_damage_qa')) throw new Error('Disposable CI database required');
        db = new PrismaService();
        for (const statement of [
            'CREATE SCHEMA IF NOT EXISTS auth', 'CREATE SCHEMA IF NOT EXISTS storage',
            `DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF; IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF; END $$`,
            `CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY, email text, created_at timestamptz NOT NULL, email_confirmed_at timestamptz, phone_confirmed_at timestamptz, last_sign_in_at timestamptz, invited_at timestamptz, deleted_at timestamptz, banned_until timestamptz, is_anonymous boolean DEFAULT false, raw_app_meta_data jsonb, recovery_sent_at timestamptz)`,
            `CREATE TABLE IF NOT EXISTS auth.identities (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES auth.users ON DELETE CASCADE, provider text)`,
            `CREATE TABLE IF NOT EXISTS auth.sessions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES auth.users ON DELETE CASCADE)`,
            `CREATE TABLE IF NOT EXISTS storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner uuid, owner_id text)`,
        ]) await db.$executeRawUnsafe(statement);
        const connection = new URL(process.env.DATABASE_URL!);
        connection.searchParams.delete('schema');
        execFileSync('psql', [connection.toString(), '-v', 'ON_ERROR_STOP=1', '-f', resolve('prisma/manual-migrations/20261129_unverified_signup_retention.sql')], { stdio: 'pipe' });
        execFileSync('psql', [connection.toString(), '-v', 'ON_ERROR_STOP=1', '-f', resolve('prisma/manual-migrations/20261129_unverified_signup_age_from_creation.sql')], { stdio: 'pipe' });
    });
    beforeEach(async () => {
        await db.$executeRaw`UPDATE carmazium_maintenance.signup_retention_policy SET activated_at=now(), enabled=true`;
    });
    afterEach(async () => {
        for (const id of ids) {
            await db.$executeRaw`DELETE FROM carmazium_maintenance.signup_cleanup_claims WHERE user_id=${id}::uuid`;
            await db.$executeRaw`DELETE FROM storage.objects WHERE owner=${id}::uuid OR owner_id=${id}`;
            await db.$executeRaw`DELETE FROM auth.users WHERE id=${id}::uuid`;
        }
        await db.user.deleteMany({ where: { id: { in: profiles } } });
        ids=[]; profiles=[];
    });
    afterAll(async () => { await db?.$disconnect(); });
    async function signup(extra = '') {
        const id=randomUUID(); ids.push(id);
        await db.$executeRaw`INSERT INTO auth.users(id,email,created_at,raw_app_meta_data) VALUES (${id}::uuid,${id+'@invalid.example'},now()-interval '31 days','{"provider":"email"}'::jsonb)`;
        if (extra) await db.$executeRawUnsafe(`UPDATE auth.users SET ${extra} WHERE id=$1::uuid`,id);
        return id;
    }
    async function eligible(id: string) { return (await db.$queryRaw<Array<{ok:boolean}>>`SELECT carmazium_maintenance.can_purge_signup(${id}::uuid) AS ok`)[0].ok; }
    async function claim(id: string) { return (await db.$queryRaw<Array<{ok:boolean}>>`SELECT carmazium_maintenance.claim_signup(${id}::uuid,${randomUUID()}::uuid) AS ok`)[0].ok; }
    it('expires old signups from creation regardless of policy activation and protects recent signups', async () => {
        const id=await signup();
        await db.$executeRaw`UPDATE carmazium_maintenance.signup_retention_policy SET activated_at=now()`;
        expect(await eligible(id)).toBe(true);
        await db.$executeRaw`UPDATE carmazium_maintenance.signup_retention_policy SET activated_at=now()+interval '1 day'`;
        expect(await eligible(id)).toBe(true);
        const recent=await signup("created_at=now()-interval '29 days'");
        expect(await eligible(recent)).toBe(false);
    });
    it.each([
        'email_confirmed_at=now()', 'phone_confirmed_at=now()', 'last_sign_in_at=now()',
        'invited_at=now()', 'deleted_at=now()', "banned_until=now()+interval '1 day'", 'is_anonymous=true',
        `raw_app_meta_data='{"provider":"apple"}'::jsonb`, `raw_app_meta_data='{"provider":"email","role":"ADMIN"}'::jsonb`,
    ])('preserves protected signup state: %s', async state => { expect(await eligible(await signup(state))).toBe(false); });
    it('protects all profiles, even when email matches a different legacy id', async () => {
        const id=await signup(); const profileId=randomUUID(); profiles.push(profileId);
        await db.user.create({data:{id:profileId,email:id+'@invalid.example',passwordHash:'synthetic'}});
        expect(await eligible(id)).toBe(false);
    });
    it('protects stored files, sessions and linked non-email identities', async () => {
        const file=await signup(), session=await signup(), social=await signup();
        await db.$executeRaw`INSERT INTO storage.objects(owner_id) VALUES (${file})`;
        await db.$executeRaw`INSERT INTO auth.sessions(user_id) VALUES (${session}::uuid)`;
        await db.$executeRaw`INSERT INTO auth.identities(user_id,provider) VALUES (${social}::uuid,'google')`;
        expect(await eligible(file)).toBe(false);expect(await eligible(session)).toBe(false);expect(await eligible(social)).toBe(false);
    });
    it('claims exclusively, removes an expired unused signup and frees the same address for registration', async () => {
        const id=await signup();expect(await claim(id)).toBe(true);expect(await claim(id)).toBe(false);
        await db.$executeRaw`INSERT INTO auth.identities(user_id,provider) VALUES (${id}::uuid,'email')`;
        expect(await db.$executeRaw`DELETE FROM auth.users WHERE id=${id}::uuid`).toBe(1);
        expect(await db.$queryRaw`SELECT * FROM carmazium_maintenance.signup_cleanup_claims WHERE user_id=${id}::uuid`).toEqual([]);
        const next=randomUUID();ids.push(next);
        await db.$executeRaw`INSERT INTO auth.users(id,email,created_at,raw_app_meta_data) VALUES (${next}::uuid,${id+'@invalid.example'},now(),'{"provider":"email"}'::jsonb)`;
        expect(await eligible(next)).toBe(false);
    });
    it('blocks deletion if confirmation completes after a cleanup claim', async () => {
        const id=await signup();expect(await claim(id)).toBe(true);
        await db.$executeRaw`UPDATE auth.users SET email_confirmed_at=now() WHERE id=${id}::uuid`;
        await expect(db.$executeRaw`DELETE FROM auth.users WHERE id=${id}::uuid`).rejects.toThrow('no longer eligible');
    });
    it('blocks a waiting delete when a concurrent verification commits first', async () => {
        const id=await signup();expect(await claim(id)).toBe(true);
        let signalUpdated!:()=>void, commit!:()=>void;
        const updated=new Promise<void>(r=>signalUpdated=r), mayCommit=new Promise<void>(r=>commit=r);
        const update=db.$transaction(async tx=>{await tx.$executeRaw`UPDATE auth.users SET email_confirmed_at=now() WHERE id=${id}::uuid`;signalUpdated();await mayCommit;},{timeout:10000});
        await updated;
        const deletion=db.$executeRaw`DELETE FROM auth.users WHERE id=${id}::uuid`.then(()=>null,error=>error);
        let waiting=false;
        try {
            for(let i=0;i<50;i++){
                const rows=await db.$queryRaw<Array<{waiting:boolean}>>`SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'DELETE FROM auth.users%') AS waiting`;
                if(rows[0].waiting){waiting=true;break;}await new Promise(r=>setTimeout(r,10));
            }
        } finally { commit(); }
        await update; expect(waiting).toBe(true);expect(String(await deletion)).toContain('no longer eligible');
    });
    it('cannot be called by the public API roles and can be paused', async () => {
        const id=await signup();
        await db.$executeRaw`UPDATE carmazium_maintenance.signup_retention_policy SET enabled=false`;
        expect(await eligible(id)).toBe(false);
        await expect(db.$transaction(async tx=>{await tx.$executeRawUnsafe('SET LOCAL ROLE anon');await tx.$queryRaw`SELECT * FROM carmazium_maintenance.expired_signups(250)`;})).rejects.toThrow('permission denied');
    });
});
