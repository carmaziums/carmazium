import { LiveAuctionEmailQueue } from './live-auction-email-queue';

describe('live auction email safety', () => {
    const row = { id: 'digest', userId: 'seller', entityId: 'auction', data: { runStart: '2026-11-30T10:00:00.000Z', claimedAt: 'now' } };
    function setup() {
        const db: any = { $queryRaw: jest.fn().mockResolvedValue([row]), $executeRaw: jest.fn().mockResolvedValue(1),
            auction: { findUnique: jest.fn().mockResolvedValue({ id: 'auction', listingId: 'listing', status: 'ACTIVE',
                startTime: new Date(row.data.runStart), endTime: new Date(Date.now()+600000), reservePrice: 9000,
                listing: { title: 'Synthetic vehicle', sellerId: 'seller', status: 'ACTIVE' } }) },
            bid: { findFirst: jest.fn().mockResolvedValue({ amount: 8000 }) },
            user: { findUnique: jest.fn().mockResolvedValue({ email: 'seller@example.invalid' }) } };
        const email = { sendAuctionProvisionalOfferEmail: jest.fn().mockResolvedValue({ id: 'provider' }) };
        const allowed = jest.fn().mockResolvedValue(true);
        const queue = new LiveAuctionEmailQueue(db, email as any, allowed);
        return { db, email, allowed, queue };
    }
    it('submits the current highest price, not the earlier bid in the queued event', async () => {
        const { queue, email }=setup(); await queue.process();
        expect(email.sendAuctionProvisionalOfferEmail).toHaveBeenCalledWith(expect.objectContaining({ amount:8000, ended:false }));
    });
    it.each(['ENDED','CANCELLED'])('does not send an obsolete live-price email when auction is %s',async status=>{
        const {db,email,queue}=setup(); const auction=await db.auction.findUnique(); auction.status=status;
        await queue.process(); expect(email.sendAuctionProvisionalOfferEmail).not.toHaveBeenCalled();
    });
    it('honours seller email preferences',async()=>{ const {queue,allowed,email}=setup();allowed.mockResolvedValue(false);
        await queue.process();expect(email.sendAuctionProvisionalOfferEmail).not.toHaveBeenCalled(); });
    it('suppresses old-run summaries after relisting',async()=>{const {queue,db,email}=setup();
        (await db.auction.findUnique()).startTime=new Date();await queue.process();expect(email.sendAuctionProvisionalOfferEmail).not.toHaveBeenCalled();});
    it('does not email a below-reserve offer after reserve is met',async()=>{const {queue,db,email}=setup();
        db.bid.findFirst.mockResolvedValue({amount:10000});await queue.process();expect(email.sendAuctionProvisionalOfferEmail).not.toHaveBeenCalled();});
    it('records an unconfirmed submission without replaying it',async()=>{const {queue,db,email}=setup();
        email.sendAuctionProvisionalOfferEmail.mockRejectedValue(new Error('SMTP response lost'));await queue.process();
        expect(email.sendAuctionProvisionalOfferEmail).toHaveBeenCalledTimes(1);
        expect(db.$executeRaw.mock.calls[0]).toEqual(expect.arrayContaining(['failed','submission-unconfirmed']));});
});
