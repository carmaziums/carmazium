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
