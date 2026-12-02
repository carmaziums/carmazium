import { commercialPerformance } from '../admin/commercial-performance';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { BidsService } from './bids.service';
import { LiveAuctionEmailQueue } from '../notifications/live-auction-email-queue';
const integration=process.env.TRADE_POSTGRES_TEST==='1'?describe:describe.skip;
integration('growth corrections against disposable PostgreSQL',()=>{
    let db:PrismaService;let queue:LiveAuctionEmailQueue;let bidding:BidsService;
    const ids:string[]=[];let listingId:string;let auctionId:string;
    const runStart=new Date(Date.now()-3600000);
    const email={sendAuctionProvisionalOfferEmail:jest.fn().mockResolvedValue({id:'synthetic-provider'})};
    beforeAll(async()=>{
        if(!process.env.DATABASE_URL?.includes('@127.0.0.1:5432/carmazium_damage_qa'))throw new Error('Disposable database only');
        db=new PrismaService();
        const grantSchema=readFileSync(join(__dirname,'../../prisma/manual-migrations/20260928_admin_free_purchase_grants.sql'),'utf8');
        for(const sql of grantSchema.split(';').filter(s=>s.trim()))await db.$executeRawUnsafe(sql);
        for(const role of ['anon','authenticated']) await db.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${role}') THEN CREATE ROLE ${role}; END IF; END $$`);
        for(const sql of readFileSync(join(__dirname,'../../prisma/manual-migrations/20261130_email_delivery_controls.sql'),'utf8').split(';').filter(s=>s.trim())) await db.$executeRawUnsafe(sql);
        queue=new LiveAuctionEmailQueue(db,email as any,async()=>true);
        for(let i=0;i<3;i++){
            const user=await db.user.create({data:{email:`growth-${randomUUID()}@example.invalid`,passwordHash:'synthetic-only',role:i?'DEALER':'SELLER'}});ids.push(user.id);
            if(i)await db.dealerProfile.create({data:{userId:user.id,companyName:`Synthetic independently verified dealer ${i}`,vatNumber:randomUUID(),isVerified:true}});
        }
        const listing=await db.listing.create({data:{slug:`growth-${randomUUID()}`,sellerId:ids[0],title:'Synthetic controlled auction',type:'AUCTION',status:'ACTIVE',price:9000,location:'Birmingham'}});listingId=listing.id;
        const auction=await db.auction.create({data:{listingId,startTime:runStart,endTime:new Date(Date.now()+3600000),reservePrice:9000,startingBid:5000,minIncrement:100,status:'ACTIVE'}});auctionId=auction.id;
        bidding=new BidsService(db,{broadcastBid:jest.fn(),broadcastAuctionExtended:jest.fn(),broadcastBuyItNowCancelled:jest.fn()} as any,
            {create:jest.fn().mockResolvedValue(null),liveAuctionEmails:queue} as any,email as any);
        for(const sql of readFileSync(join(__dirname,'../../scripts/dealer-role-integrity.sql'),'utf8').split('-- statement-break'))await db.$executeRawUnsafe(sql);
    });
    afterAll(async()=>{
        if(!db)return;
        await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS verified_dealer_profile_role_integrity ON dealer_profiles');
        await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS verified_dealer_user_role_integrity ON users');
        await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS public.enforce_verified_dealer_role()');
        await db.notification.deleteMany({where:{userId:{in:ids}}});
        await db.analyticsEvent.deleteMany({where:{userId:{in:ids}}});
        await db.transaction.deleteMany({where:{userId:{in:ids}}});
        await db.bid.deleteMany({where:{listingId}});await db.auction.deleteMany({where:{id:auctionId}});
        await db.listing.deleteMany({where:{id:listingId}});await db.dealerProfile.deleteMany({where:{userId:{in:ids}}});
        await db.user.deleteMany({where:{id:{in:ids}}});await db.$disconnect();
    });
    it('allows two separate verified dealers to bid on the same auction through the actual bidding service',async()=>{
        await bidding.create(ids[1],{listingId,amount:3500});
        await bidding.create(ids[2],{listingId,amount:3600});
        expect((await db.bid.findMany({where:{listingId},distinct:['bidderId']})).length).toBe(2);
        await new Promise(resolve=>setTimeout(resolve,100));
    });
    it('rejects an unverified buyer even when given a self-selected DEALER role',async()=>{
        await db.user.update({where:{id:ids[0]},data:{role:'DEALER'}});
        await expect(bidding.create(ids[0],{listingId,amount:3700})).rejects.toThrow('verified dealers');
    });
    it('blocks a raw database downgrade and rolls back without losing dealer permissions',async()=>{
        await expect(db.user.update({where:{id:ids[1]},data:{role:'BUYER'}})).rejects.toThrow();
        expect((await db.user.findUniqueOrThrow({where:{id:ids[1]}})).role).toBe('DEALER');
    });
    it('allows atomic approval even when profile is updated before the user role',async()=>{
        const user=await db.user.create({data:{email:`growth-${randomUUID()}@example.invalid`,passwordHash:'synthetic',role:'BUYER'}});ids.push(user.id);
        await db.$transaction(async tx=>{
            await tx.dealerProfile.create({data:{userId:user.id,companyName:'Synthetic approved',vatNumber:randomUUID(),isVerified:true}});
            await tx.user.update({where:{id:user.id},data:{role:'DEALER'}});
        });
        expect((await db.user.findUniqueOrThrow({where:{id:user.id}})).role).toBe('DEALER');
    });
    it('separates paid fees, waivers, failures and unknown zero receipts using real SQL',async()=>{
        const date=new Date('2036-11-15T12:00:00Z');
        await db.transaction.createMany({data:[
            {userId:ids[1],type:'COMMISSION',status:'COMPLETED',amount:125,createdAt:date},
            {userId:ids[1],type:'COMMISSION',status:'COMPLETED',amount:0,description:'Admin-granted free auction purchase (synthetic)',createdAt:date},
            {userId:ids[1],type:'COMMISSION',status:'COMPLETED',amount:0,createdAt:date},
            {userId:ids[1],type:'COMMISSION',status:'FAILED',amount:125,createdAt:date},
            {userId:ids[1],type:'LISTING_FEE',status:'COMPLETED',amount:1,createdAt:date},
            {userId:ids[1],type:'HPI_REPORT',status:'COMPLETED',amount:9.99,createdAt:date},
            {userId:ids[1],type:'COMMISSION',status:'COMPLETED',amount:125,createdAt:date,deletedAt:date},
        ]});
        const report=await commercialPerformance(db,'2036-11-01','2036-11-30');
        expect(report.current).toMatchObject({paidCommissionCount:1,paidCommissionGBP:125,waivedCommissionCount:1,unclassifiedZeroCommissionCount:1,failedPaymentRecords:1,retailFeesGBP:1,hpiRevenueGBP:9.99});
        expect(report.previousFrom).toBe('2036-10-01');expect(report.previousTo).toBe('2036-10-31');
        expect(report.previous.paidCommissionCount).toBe(0);
        await db.analyticsEvent.create({data:{userId:ids[1],type:'owner_commercial_exemption_confirmed',payload:{classification:'OWNER_RELATED_BUSINESS'}}});
        const classified=await commercialPerformance(db,'2036-11-01','2036-11-30');
        expect(classified.current.ownerRelatedWaivedCommissions).toBe(1);
        expect(classified.current.waivedCommissionCount).toBe(1);
        expect(classified.current.paidCommissionGBP).toBe(125);
        expect(report.snapshot.dealerRoleMismatches).toBe(0);
        expect(report.limitations.join(' ')).toContain('Net profit');
    });
    it('coalesces 54 concurrent bid events and two competing workers into one email submission',async()=>{
        const at=Date.now();await Promise.all(Array.from({length:54},(_,i)=>queue.enqueue({auctionId,userId:ids[0],runStart:runStart.toISOString(),bidId:`synthetic-${i}`,bidAt:new Date(at+i).toISOString(),amount:3700+i})));
        const rows=await db.notification.findMany({where:{userId:ids[0],type:'AUCTION_LIVE_OFFER_DIGEST'}});
        expect(rows).toHaveLength(1);expect((rows[0].data as any).amount).toBe(3753);
        await db.$executeRaw`UPDATE notifications SET data=data || jsonb_build_object('notBefore',NOW()-interval '1 minute') WHERE id=${rows[0].id}`;
        const worker2=new LiveAuctionEmailQueue(db,email as any,async()=>true);
        await Promise.all([queue.process(),worker2.process()]);expect(email.sendAuctionProvisionalOfferEmail).toHaveBeenCalledTimes(1);
        await queue.process();expect(email.sendAuctionProvisionalOfferEmail).toHaveBeenCalledTimes(1);
        await queue.enqueue({auctionId,userId:ids[0],runStart:runStart.toISOString(),bidId:'next',bidAt:new Date(at+100).toISOString(),amount:3800});
        const next=await db.notification.findUniqueOrThrow({where:{id:rows[0].id}});const data=next.data as any;
        expect(new Date(data.notBefore).getTime()-new Date(data.claimedAt).getTime()).toBeGreaterThanOrEqual(600000);
    });
});
