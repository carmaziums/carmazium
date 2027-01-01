import { queueTrustpilotListingPublication } from './trustpilot-invitations';
import { TrustpilotInvitationsService } from './trustpilot-invitations.service';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { EmailDeliveryService } from './email-delivery.service';
import { recipientHash } from './email-delivery-policy';
const integration=process.env.TRADE_POSTGRES_TEST==='1'?describe:describe.skip;
integration('durable email policy against disposable PostgreSQL',()=>{
    let db:PrismaService;let delivery:EmailDeliveryService;
    const email=`delivery-${randomUUID()}@example.invalid`;
    beforeAll(async()=>{
        if(!process.env.DATABASE_URL?.includes('@127.0.0.1:5432/carmazium_damage_qa'))throw new Error('Disposable database only');
        db=new PrismaService();delivery=new EmailDeliveryService(db);
        for(const role of ['anon','authenticated']) await db.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${role}') THEN CREATE ROLE ${role}; END IF; END $$`);
        for(const sql of readFileSync(join(__dirname,'../../prisma/manual-migrations/20261130_email_delivery_controls.sql'),'utf8').split(';').filter(s=>s.trim())) await db.$executeRawUnsafe(sql);
    });
    afterAll(async()=>{
        if(!db)return;
        for(const table of ['email_delivery_blocks','email_submission_receipts','email_verification_limits'])await db.$executeRawUnsafe(`DELETE FROM ${table} WHERE "recipientHash"=$1`,recipientHash(email));
        await db.$disconnect();
    });
    it('admits one of 40 concurrent requests across multiple workers',async()=>{
        const other=new EmailDeliveryService(db);
        const results=await Promise.all(Array.from({length:40},(_,i)=>(i%2?delivery:other).claimVerification(email)));
        expect(results.filter(Boolean)).toHaveLength(1);
    });
    it('requires both the actual message ID and actual recipient',async()=>{
        await delivery.accepted('synthetic-message',[email],'gmail');
        expect(await delivery.matchesSubmission('synthetic-message',email)).toBe(true);
        expect(await delivery.matchesSubmission('unknown',email)).toBe(false);
        expect(await delivery.matchesSubmission('synthetic-message','other@example.invalid')).toBe(false);
    });
    it('enforces a daily maximum and permits a later window',async()=>{
        await db.$executeRaw`UPDATE email_verification_limits SET "lastAttemptAt"=NOW()-interval '11 minutes',attempts=3 WHERE "recipientHash"=${recipientHash(email)}`;
        expect(await delivery.claimVerification(email)).toBe(false);
        await db.$executeRaw`UPDATE email_verification_limits SET "windowStartedAt"=NOW()-interval '25 hours' WHERE "recipientHash"=${recipientHash(email)}`;
        expect(await delivery.claimVerification(email)).toBe(true);
    });
    it('does not turn repeated temporary reports into a perpetual hold',async()=>{
        await delivery.recordFailure(email,'TEMPORARY','temporary-1');
        await db.$executeRaw`UPDATE email_delivery_blocks SET "blockedUntil"=NOW()-interval '1 minute' WHERE "recipientHash"=${recipientHash(email)}`;
        await delivery.recordFailure(email,'TEMPORARY','temporary-1');
        expect(await delivery.allowed(email)).toBe(true);
    });
    it('never weakens a hard bounce because a later temporary report arrives',async()=>{
        await delivery.recordFailure(email,'INVALID_RECIPIENT','hard-1');
        await delivery.recordFailure(email,'TEMPORARY','temporary-2');
        expect(await delivery.allowed(email)).toBe(false);expect(await delivery.claimVerification(email)).toBe(false);
        const rows=await db.$queryRaw<any[]>`SELECT reason,"blockedUntil" FROM email_delivery_blocks WHERE "recipientHash"=${recipientHash(email)}`;
        expect(rows[0]).toMatchObject({reason:'INVALID_RECIPIENT',blockedUntil:null});
    });
});

integration('Trustpilot outbox against disposable PostgreSQL', () => {
    let db: PrismaService; let other: PrismaService; let userId: string;
    const listingIds: string[] = [];
    const oldEnabled = process.env.TRUSTPILOT_AFS_ENABLED;
    const oldAddress = process.env.TRUSTPILOT_AFS_EMAIL;
    beforeAll(async () => {
        const target = new URL(process.env.DATABASE_URL || 'http://invalid');
        if (target.hostname !== '127.0.0.1' || target.port !== '5432' || target.pathname !== '/carmazium_damage_qa') {
            throw new Error('Disposable localhost carmazium_damage_qa database only');
        }
        db = new PrismaService(); other = new PrismaService();
        // Keep DO $$ blocks intact while executing the exact additive migration
        // in one transaction. No production URL, SMTP provider or customer fixture is used.
        const sql = readFileSync(join(__dirname, '../../prisma/manual-migrations/20261231_trustpilot_listing_invitations.sql'), 'utf8').replace(/^--.*$/gm, '');
        const statements: string[] = []; let dollar = false; let start = 0;
        for (let i = 0; i < sql.length; i++) {
            if (sql.slice(i, i + 2) === '$$') { dollar = !dollar; i++; }
            else if (sql[i] === ';' && !dollar) { statements.push(sql.slice(start, i).trim()); start = i + 1; }
        }
        await db.$transaction(async tx => {
            for (const statement of statements.filter(s => s && !/^(BEGIN|COMMIT)$/.test(s))) await tx.$executeRawUnsafe(statement);
        });
        const user = await db.user.create({ data: {
            email: `trustpilot-${randomUUID()}@customer-mail.co.uk`, passwordHash: 'synthetic-only', role: 'SELLER', isEmailVerified: true,
        } });
        userId = user.id;
        process.env.TRUSTPILOT_AFS_ENABLED = 'true';
        process.env.TRUSTPILOT_AFS_EMAIL = 'synthetic-route@invite.trustpilot.com';
    });
    beforeEach(async () => { await db.$executeRaw`DELETE FROM public.trustpilot_listing_invitations WHERE "userId" = ${userId}`; });
    afterAll(async () => {
        oldEnabled === undefined ? delete process.env.TRUSTPILOT_AFS_ENABLED : process.env.TRUSTPILOT_AFS_ENABLED = oldEnabled;
        oldAddress === undefined ? delete process.env.TRUSTPILOT_AFS_EMAIL : process.env.TRUSTPILOT_AFS_EMAIL = oldAddress;
        if (db) {
            await db.listing.deleteMany({ where: { id: { in: listingIds } } });
            if (userId) await db.user.delete({ where: { id: userId } });
            await db.$disconnect();
        }
        if (other) await other.$disconnect();
    });
    async function listing() {
        const saved = await db.listing.create({ data: {
            sellerId: userId, title: 'Synthetic Trustpilot concurrency fixture', price: 1000,
            slug: `trustpilot-${randomUUID()}`, images: [], videoUrls: [], status: 'DRAFT',
        } });
        listingIds.push(saved.id); return saved;
    }
    it('keeps the outbox behind RLS and denies frontend-role table privileges', async () => {
        const tables = await db.$queryRaw<Array<{ relrowsecurity: boolean }>>`
            SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relname = 'trustpilot_listing_invitations'`;
        expect(tables).toEqual([{ relrowsecurity: true }]);
        const roles = await db.$queryRaw<Array<{ rolname: string }>>`SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated')`;
        for (const role of roles) {
            const rights = await db.$queryRaw<any[]>`
                SELECT has_table_privilege(${role.rolname}, 'public.trustpilot_listing_invitations', 'SELECT') AS can_read,
                       has_table_privilege(${role.rolname}, 'public.trustpilot_listing_invitations', 'INSERT') AS can_insert,
                       has_table_privilege(${role.rolname}, 'public.trustpilot_listing_invitations', 'UPDATE') AS can_update,
                       has_table_privilege(${role.rolname}, 'public.trustpilot_listing_invitations', 'DELETE') AS can_delete`;
            expect(rights).toEqual([{ can_read: false, can_insert: false, can_update: false, can_delete: false }]);
        }
    });
    it('rolls back the invitation with the publication transaction', async () => {
        const item = await listing();
        await expect(db.$transaction(async tx => {
            await tx.listing.update({ where: { id: item.id }, data: { status: 'ACTIVE' } });
            await queueTrustpilotListingPublication(tx, item);
            throw new Error('synthetic publication rollback');
        })).rejects.toThrow('synthetic publication rollback');
        expect((await db.listing.findUniqueOrThrow({ where: { id: item.id } })).status).toBe('DRAFT');
        const rows = await db.$queryRaw<any[]>`SELECT * FROM public.trustpilot_listing_invitations WHERE "listingId" = ${item.id}`;
        expect(rows).toHaveLength(0);
    });
    it('deduplicates concurrent publication captures by the listing primary key', async () => {
        const item = await listing();
        await Promise.all(Array.from({ length: 12 }, () => db.$transaction(tx => queueTrustpilotListingPublication(tx, item))));
        const rows = await db.$queryRaw<any[]>`SELECT state FROM public.trustpilot_listing_invitations WHERE "listingId" = ${item.id}`;
        expect(rows).toEqual([{ state: 'PENDING' }]);
    });
    it('lets only one independent worker submit a claimed row and never reclaims it', async () => {
        const item = await listing(); await db.$transaction(tx => queueTrustpilotListingPublication(tx, item));
        const email = { sendEmail: jest.fn().mockResolvedValue({ id: 'synthetic-accepted' }) };
        const delivery = { allowed: jest.fn().mockResolvedValue(true) };
        const a = new TrustpilotInvitationsService(db, email as any, delivery as any);
        const b = new TrustpilotInvitationsService(other, email as any, delivery as any);
        await Promise.all([a.process(), b.process()]); await Promise.all([a.process(), b.process()]);
        expect(email.sendEmail).toHaveBeenCalledTimes(1);
        const rows = await db.$queryRaw<any[]>`SELECT state FROM public.trustpilot_listing_invitations WHERE "listingId" = ${item.id}`;
        expect(rows).toEqual([{ state: 'SUBMITTED' }]);
    });
});
