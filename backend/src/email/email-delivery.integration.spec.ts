import { AdminService } from '../admin/admin.service';
import { AuctionsService } from '../auctions/auctions.service';
import { ListingsService } from '../listings/listings.service';
import { queueTrustpilotSaleCompletion } from './trustpilot-invitations';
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


integration('Trustpilot completion outbox against disposable PostgreSQL', () => {
    let db: PrismaService; let other: PrismaService; let sellerId: string; let buyerId: string;
    const listingIds: string[] = [];
    const oldEnabled = process.env.TRUSTPILOT_AFS_ENABLED;
    const oldAddress = process.env.TRUSTPILOT_AFS_EMAIL;
    beforeAll(async () => {
        const target = new URL(process.env.DATABASE_URL || 'http://invalid');
        if (target.hostname !== '127.0.0.1' || target.port !== '5432' || target.pathname !== '/carmazium_damage_qa') {
            throw new Error('Disposable localhost carmazium_damage_qa database only');
        }
        db = new PrismaService(); other = new PrismaService();
        for (const role of ['anon', 'authenticated', 'service_role']) {
            await db.$executeRawUnsafe("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='" + role + "') THEN CREATE ROLE " + role + "; END IF; END $$");
        }
        // Execute exact forward migrations, including DO blocks, on a disposable database only.
        for (const name of ['20261231_trustpilot_listing_invitations.sql', '20270101_trustpilot_sale_invitations.sql']) {
            const sql = readFileSync(join(__dirname, '../../prisma/manual-migrations', name), 'utf8').replace(/^[ \t]*--.*$/gm, '');
            const statements: string[] = []; let dollar = false; let start = 0;
            for (let i = 0; i < sql.length; i++) {
                if (sql.slice(i, i + 2) === '$$') { dollar = !dollar; i++; }
                else if (sql[i] === ';' && !dollar) { statements.push(sql.slice(start, i).trim()); start = i + 1; }
            }
            await db.$transaction(async tx => {
                for (const statement of statements.filter(s => s && !/^(BEGIN|COMMIT)$/.test(s))) await tx.$executeRawUnsafe(statement);
            });
        }
        for (const role of ['SELLER', 'BUYER'] as const) {
            const user = await db.user.create({ data: {
                email: 'trustpilot-' + randomUUID() + '@customer-mail.co.uk', passwordHash: 'synthetic-only', role, isEmailVerified: true,
            } });
            if (role === 'SELLER') sellerId = user.id; else buyerId = user.id;
        }
        process.env.TRUSTPILOT_AFS_ENABLED = 'true';
        process.env.TRUSTPILOT_AFS_EMAIL = 'synthetic-route@invite.trustpilot.com';
    });
    beforeEach(async () => {
        process.env.TRUSTPILOT_AFS_ENABLED = 'true';
        await db.$executeRawUnsafe('DELETE FROM public.trustpilot_sale_invitations WHERE "listingId" = ANY($1::text[])', listingIds);
        await db.$executeRawUnsafe('DELETE FROM public.trustpilot_listing_invitations WHERE "listingId" = ANY($1::text[])', listingIds);
    });
    afterAll(async () => {
        oldEnabled === undefined ? delete process.env.TRUSTPILOT_AFS_ENABLED : process.env.TRUSTPILOT_AFS_ENABLED = oldEnabled;
        oldAddress === undefined ? delete process.env.TRUSTPILOT_AFS_EMAIL : process.env.TRUSTPILOT_AFS_EMAIL = oldAddress;
        if (db) {
            await db.saleCancellationRequest.deleteMany({ where: { listingId: { in: listingIds } } });
            await db.analyticsEvent.deleteMany({ where: { userId: { in: [sellerId, buyerId].filter(Boolean) } } });
            await db.listing.deleteMany({ where: { id: { in: listingIds } } });
            await db.user.deleteMany({ where: { id: { in: [sellerId, buyerId].filter(Boolean) } } });
            await db.$disconnect();
        }
        if (other) await other.$disconnect();
    });
    async function listing(status: 'ACTIVE' | 'SOLD' = 'SOLD') {
        const item = await db.listing.create({ data: {
            sellerId, title: 'Synthetic Trustpilot completion fixture', price: 1000, type: 'CLASSIFIED',
            slug: 'trustpilot-' + randomUUID(), images: [], videoUrls: [], status,
        } });
        listingIds.push(item.id); return item;
    }
    async function sale() {
        const item = await listing();
        return db.sale.create({ data: { listingId: item.id, sellerId, buyerId, soldPrice: 1000 } });
    }
    const rowsFor = (id: string) => db.$queryRawUnsafe<any[]>('SELECT * FROM public.trustpilot_sale_invitations WHERE "listingId"=$1 ORDER BY "completionKey",party', id);
    function services() {
        const email = { sendHandoverApprovedEmail: jest.fn().mockResolvedValue(undefined) };
        const notifications = { create: jest.fn().mockResolvedValue({}) };
        const listings = new ListingsService(db, {} as any, {} as any, {} as any, notifications as any, {} as any);
        const admin = new AdminService(db, { isStripeInTestMode: () => false } as any, email as any,
            { sendNotification: jest.fn() } as any, notifications as any, {} as any,
            { assertHandoverBusinessRules: jest.fn().mockResolvedValue(undefined) } as any, {} as any);
        return { listings, admin };
    }
    async function auctionSale() {
        const saved = await sale();
        await db.listing.update({ where: { id: saved.listingId }, data: { type: 'AUCTION' } });
        const fee = await db.transaction.create({ data: {
            userId: buyerId, listingId: saved.listingId, type: 'COMMISSION', status: 'COMPLETED', amount: 125,
        } });
        const auction = await db.auction.create({ data: {
            listingId: saved.listingId, status: 'ENDED', winnerId: buyerId,
            buyerFeePaid: true, buyerFeeTransactionId: fee.id, startTime: new Date(Date.now() - 7200000),
            endTime: new Date(Date.now() - 3600000), reservePrice: 900, startingBid: 700, minIncrement: 100,
            handoverSubmittedAt: new Date(), handoverProofPath: 'synthetic-private-proof',
        } });
        return { saved, auction };
    }
    it('enforces RLS and denies PUBLIC-facing and service-role table privileges', async () => {
        const tables = await db.$queryRawUnsafe<any[]>("SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='trustpilot_sale_invitations'");
        expect(tables).toEqual([{ relrowsecurity: true }]);
        for (const role of ['anon', 'authenticated', 'service_role']) {
            const rights = await db.$queryRawUnsafe<any[]>(
                "SELECT has_table_privilege($1, 'public.trustpilot_sale_invitations', 'SELECT') AS can_read, has_table_privilege($1, 'public.trustpilot_sale_invitations', 'INSERT') AS can_insert, has_table_privilege($1, 'public.trustpilot_sale_invitations', 'UPDATE') AS can_update, has_table_privilege($1, 'public.trustpilot_sale_invitations', 'DELETE') AS can_delete", role);
            expect(rights).toEqual([{ can_read: false, can_insert: false, can_update: false, can_delete: false }]);
        }
    });
    it.each([null, 'not-a-valid-hash'])('rejects a guest row with missing or malformed email identity %p', async hash => {
        const saved = await sale();
        await expect(db.$executeRawUnsafe('INSERT INTO public.trustpilot_sale_invitations ("completionKey",party,"listingId","saleId","recipientEmailHash") VALUES ($1,\'BUYER\',$2,$3,$4)',
            'sale:' + saved.id, saved.listingId, saved.id, hash)).rejects.toThrow();
    });
    it('rolls back both party invitations with the retail completion', async () => {
        const item = await listing('ACTIVE');
        await expect(db.$transaction(async tx => {
            await tx.listing.update({ where: { id: item.id }, data: { status: 'SOLD' } });
            const saved = await tx.sale.create({ data: { listingId: item.id, sellerId, buyerId, soldPrice: 1000 } });
            await queueTrustpilotSaleCompletion(tx, saved.id);
            throw new Error('synthetic completion rollback');
        })).rejects.toThrow('synthetic completion rollback');
        expect((await db.listing.findUniqueOrThrow({ where: { id: item.id } })).status).toBe('ACTIVE');
        expect(await db.sale.findUnique({ where: { listingId: item.id } })).toBeNull();
        expect(await rowsFor(item.id)).toHaveLength(0);
    });
    it('deduplicates twelve concurrent captures into one row for each recorded party', async () => {
        const saved = await sale();
        await Promise.all(Array.from({ length: 12 }, () => db.$transaction(tx => queueTrustpilotSaleCompletion(tx, saved.id))));
        expect((await rowsFor(saved.listingId)).map(row => row.party)).toEqual(['BUYER', 'SELLER']);
    });
    it('lets two independent workers submit each party once and never reclaims the rows', async () => {
        const saved = await sale(); await db.$transaction(tx => queueTrustpilotSaleCompletion(tx, saved.id));
        const email = { sendEmail: jest.fn().mockResolvedValue({ id: 'synthetic-accepted' }) };
        const delivery = { allowed: jest.fn().mockResolvedValue(true) };
        const a = new TrustpilotInvitationsService(db, email as any, delivery as any);
        const b = new TrustpilotInvitationsService(other, email as any, delivery as any);
        await Promise.all([a.process(), b.process()]); await Promise.all([a.process(), b.process()]);
        expect(email.sendEmail).toHaveBeenCalledTimes(2);
        expect((await rowsFor(saved.listingId)).map(row => row.state)).toEqual(['SUBMITTED', 'SUBMITTED']);
    });
    it('keeps guest preference bindings after account hard deletion without turning them into buyer identity', async () => {
        const guest = await db.user.create({ data: { email: 'guest-preference-' + randomUUID() + '@customer-mail.co.uk',
            passwordHash: 'synthetic-only', role: 'BUYER', isEmailVerified: true } });
        const saved = await sale();
        await db.sale.update({ where: { id: saved.id }, data: { buyerId: null, buyerEmail: guest.email } });
        try {
            await db.$transaction(tx => queueTrustpilotSaleCompletion(tx, saved.id));
            const captured = (await rowsFor(saved.listingId)).find(row => row.party === 'BUYER');
            expect(captured.userId).toBeNull();
            expect(captured.preferenceUserIds).toEqual([guest.id]);
            await db.user.delete({ where: { id: guest.id } });
            const email = { sendEmail: jest.fn().mockResolvedValue({ id: 'synthetic-preference-accepted' }) };
            await new TrustpilotInvitationsService(db, email as any, { allowed: jest.fn().mockResolvedValue(true) } as any).process();
            expect(email.sendEmail).toHaveBeenCalledTimes(1);
            expect((await rowsFor(saved.listingId)).find(row => row.party === 'BUYER').state).toBe('SKIPPED');
        } finally { await db.user.deleteMany({ where: { id: guest.id } }); }
    });
    it('retains legacy publication rows without delivering or reinterpreting them', async () => {
        const item = await listing();
        await db.$executeRawUnsafe('INSERT INTO public.trustpilot_listing_invitations ("listingId","userId") VALUES ($1,$2)', item.id, sellerId);
        const email = { sendEmail: jest.fn() };
        await new TrustpilotInvitationsService(db, email as any, { allowed: jest.fn() } as any).process();
        expect(email.sendEmail).not.toHaveBeenCalled();
        const old = await db.$queryRawUnsafe<any[]>('SELECT state FROM public.trustpilot_listing_invitations WHERE "listingId"=$1', item.id);
        expect(old).toEqual([{ state: 'PENDING' }]);
    });
    it('allows a genuinely new Sale after cancellation and skips deleted-sale invitations', async () => {
        const first = await sale(); await db.$transaction(tx => queueTrustpilotSaleCompletion(tx, first.id));
        await db.saleCancellationRequest.create({ data: {
            listingId: first.listingId, saleId: first.id, sellerId, buyerId, requestedById: sellerId,
            requestedByRole: 'SELLER', reason: 'MUTUAL_AGREEMENT', status: 'APPROVED', resolvedAt: new Date(),
        } });
        await db.sale.delete({ where: { id: first.id } });
        const replacement = await db.sale.create({ data: { listingId: first.listingId, sellerId, buyerId, soldPrice: 1100 } });
        await db.$transaction(tx => queueTrustpilotSaleCompletion(tx, replacement.id));
        const email = { sendEmail: jest.fn().mockResolvedValue({ id: 'synthetic-new-sale' }) };
        await new TrustpilotInvitationsService(db, email as any, { allowed: jest.fn().mockResolvedValue(true) } as any).process();
        expect(email.sendEmail).toHaveBeenCalledTimes(2);
        const rows = await rowsFor(first.listingId);
        expect(rows.filter(row => row.saleId === first.id).every(row => row.state === 'SKIPPED')).toBe(true);
        expect(rows.filter(row => row.saleId === replacement.id).map(row => row.state)).toEqual(['SUBMITTED', 'SUBMITTED']);
    });
    it.each([
        ['current-approved', false], ['previous-approved', true], ['legacy-resolved-before', true],
        ['legacy-unresolved', false], ['legacy-resolved-after', false], ['previous-pending', false],
    ])('applies current-sale cancellation scope in the real collection endpoint: %s', async (mode, allowed) => {
        const { saved, auction } = await auctionSale(); const { listings } = services();
        const handovers = new AuctionsService(db, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
        const legacy = String(mode).startsWith('legacy-');
        await db.saleCancellationRequest.create({ data: {
            listingId: saved.listingId, auctionId: auction.id, saleId: legacy ? null : mode === 'current-approved' ? saved.id : randomUUID(),
            sellerId, buyerId, requestedById: sellerId, requestedByRole: 'SELLER', reason: 'MUTUAL_AGREEMENT',
            status: mode === 'previous-pending' ? 'PENDING_ADMIN' : 'APPROVED',
            // Created before the Sale in every case: request creation alone cannot prove old completion.
            createdAt: new Date(saved.createdAt.getTime() - 120000),
            resolvedAt: mode === 'legacy-unresolved' ? null
                : new Date(saved.createdAt.getTime() + (mode === 'legacy-resolved-after' ? 60000 : -60000)),
        } });
        if (allowed) {
            await expect(handovers.assertHandoverBusinessRules(auction.id)).resolves.toBeDefined();
            await listings.confirmVehicleCollectedByBuyer(saved.id, buyerId);
            expect((await rowsFor(saved.listingId)).map(row => row.party)).toEqual(['BUYER', 'SELLER']);
        } else {
            await expect(handovers.assertHandoverBusinessRules(auction.id)).rejects.toThrow(/cancel/i);
            await expect(listings.confirmVehicleCollectedByBuyer(saved.id, buyerId)).rejects.toThrow(/cancellation/i);
            expect(await rowsFor(saved.listingId)).toHaveLength(0);
            expect((await db.sale.findUniqueOrThrow({ where: { id: saved.id } })).purchaseStatus).toBe('AWAITING_CONFIRMATION');
        }
    });
    it.each(['collection', 'approval'])('does not backfill when %s happened while disabled and the other route happens after enabling', async first => {
        const { saved, auction } = await auctionSale(); const { listings, admin } = services();
        process.env.TRUSTPILOT_AFS_ENABLED = 'false';
        if (first === 'collection') await listings.confirmVehicleCollectedByBuyer(saved.id, buyerId);
        else await admin.approveHandover(auction.id);
        process.env.TRUSTPILOT_AFS_ENABLED = 'true';
        if (first === 'collection') await admin.approveHandover(auction.id);
        else await listings.confirmVehicleCollectedByBuyer(saved.id, buyerId);
        expect(await rowsFor(saved.listingId)).toHaveLength(0);
    });
    it('serializes simultaneous collection and handover approval into the same pair of invitations', async () => {
        const { saved, auction } = await auctionSale(); const { listings, admin } = services();
        await Promise.all([listings.confirmVehicleCollectedByBuyer(saved.id, buyerId), admin.approveHandover(auction.id)]);
        expect((await rowsFor(saved.listingId)).map(row => row.party)).toEqual(['BUYER', 'SELLER']);
    });
    it('does not backfill an old retail completion when collection is first recorded after enabling', async () => {
        const saved = await sale(); const { listings } = services();
        await listings.confirmVehicleCollectedByBuyer(saved.id, buyerId);
        expect(await rowsFor(saved.listingId)).toHaveLength(0);
    });
    it('does not backfill approved handover when a prior completed stage survives collection-audit deletion', async () => {
        const { saved, auction } = await auctionSale(); const { admin } = services();
        await db.sale.update({ where: { id: saved.id }, data: { purchaseStatus: 'CHECKS_COMPLETE' } });
        await admin.approveHandover(auction.id);
        expect(await rowsFor(saved.listingId)).toHaveLength(0);
    });
});
