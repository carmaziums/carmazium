import { AdminService } from '../admin/admin.service';
import { ListingsService } from '../listings/listings.service';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuctionsService } from './auctions.service';
import { BidsService } from '../bids/bids.service';

const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;

integration('dashboard auction lifecycle on disposable PostgreSQL', () => {
  let db: PrismaService, auctions: AuctionsService, bids: BidsService;
  let seller: any, buyer: any, secondBuyer: any, outsider: any;
  const notifications = { shouldSendEmail: jest.fn().mockResolvedValue(false), create: jest.fn().mockResolvedValue({}), liveAuctionEmails: { enqueue: jest.fn().mockResolvedValue(undefined) } };
  const gateway = { broadcastBid: jest.fn(), broadcastAuctionExtended: jest.fn(),
    broadcastBuyItNowCancelled: jest.fn(), broadcastBinPending: jest.fn(), broadcastPriceUpdated: jest.fn(), broadcastAuctionEnd: jest.fn() };
  const email = new Proxy({}, { get: () => jest.fn().mockResolvedValue({}) });

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL || '');
    if (url.hostname !== '127.0.0.1' || !url.pathname.startsWith('/carmazium_damage_qa'))
      throw new Error('Disposable local PostgreSQL only');
    db = new PrismaService();
    const user = (role: any) => db.user.create({ data: {
      email: 'dashboard-lifecycle-' + randomUUID() + '@invalid.example',
      passwordHash: 'synthetic-only', role,
    } });
    seller = await user('BUYER'); outsider = await user('BUYER');
    buyer = await user('DEALER'); secondBuyer = await user('DEALER');
    for (const u of [buyer, secondBuyer]) await db.dealerProfile.create({ data: {
      userId: u.id, companyName: 'Disposable dashboard dealer', vatNumber: randomUUID(), isVerified: true,
    } });
    auctions = new AuctionsService(db, notifications as any, gateway as any, email as any,
      {} as any, { hydrateMany: async (a: any) => a } as any, {} as any);
    bids = new BidsService(db, gateway as any, notifications as any, email as any);
  });
  afterAll(async () => { if (db) await db.$disconnect(); });
  beforeEach(() => jest.clearAllMocks());

  async function fixture(status: 'ACTIVE' | 'SCHEDULED' = 'ACTIVE') {
    const l = await db.listing.create({ data: {
      slug: 'dashboard-lifecycle-' + randomUUID(), sellerId: seller.id,
      title: 'Disposable dashboard lifecycle', type: 'AUCTION', status: 'ACTIVE',
      price: 5000, location: 'Synthetic test',
    } });
    const a = await db.auction.create({ data: {
      listingId: l.id, startTime: new Date(Date.now() + (status === 'SCHEDULED' ? 3600000 : -3600000)),
      endTime: new Date(Date.now() + 86400000), reservePrice: 4000, startingBid: 3500,
      minIncrement: 100, status,
    } });
    return { l, a };
  }

  it('edits and cancels a scheduled auction without allowing an outsider to change it', async () => {
    const { l, a } = await fixture('SCHEDULED');
    await expect(auctions.update(a.id, { reservePrice: 4200 }, outsider.id)).rejects.toThrow();
    await auctions.update(a.id, { reservePrice: 4200 }, seller.id);
    expect(Number((await db.auction.findUniqueOrThrow({ where: { id: a.id } })).reservePrice)).toBe(4200);
    await expect(auctions.cancel(a.id, outsider.id)).rejects.toThrow();
    await auctions.cancel(a.id, seller.id);
    expect((await db.auction.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('CANCELLED');
    expect((await db.listing.findUniqueOrThrow({ where: { id: l.id } })).status).toBe('DRAFT');
  });

  it('takes two verified bids, closes once, and gates seller funds confirmation on the completed buyer fee', async () => {
    const { l, a } = await fixture();
    await expect(bids.create(outsider.id, { listingId: l.id, amount: 3500 })).rejects.toThrow();
    await bids.create(buyer.id, { listingId: l.id, amount: 3500 });
    await bids.create(secondBuyer.id, { listingId: l.id, amount: 4000 });
    await expect(auctions.update(a.id, { reservePrice: 4500 }, seller.id)).rejects.toThrow();
    await db.auction.update({ where: { id: a.id }, data: { endTime: new Date(Date.now() - 1000) } });
    await auctions.closeAuction(a.id);
    expect(await db.auction.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({
      status: 'ENDED', winnerId: secondBuyer.id, buyerFeePaid: false,
    });
    expect(await db.sale.count({ where: { listingId: l.id } })).toBe(1);
    const count = gateway.broadcastAuctionEnd.mock.calls.length;
    await auctions.closeAuction(a.id);
    expect(gateway.broadcastAuctionEnd).toHaveBeenCalledTimes(count);
    await expect(auctions.confirmSellerFundsReceived(a.id, seller.id)).rejects.toThrow();
    const fee = await db.transaction.create({ data: {
      userId: secondBuyer.id, listingId: l.id, type: 'COMMISSION', status: 'COMPLETED', amount: 125,
    } });
    await db.auction.update({ where: { id: a.id }, data: { buyerFeePaid: true, buyerFeeTransactionId: fee.id } });
    await expect(auctions.confirmSellerFundsReceived(a.id, outsider.id)).rejects.toThrow();
    await auctions.confirmSellerFundsReceived(a.id, seller.id);
    const first = await db.auction.findUniqueOrThrow({ where: { id: a.id } });
    await auctions.confirmSellerFundsReceived(a.id, seller.id);
    const again = await db.auction.findUniqueOrThrow({ where: { id: a.id } });
    expect(again.sellerFundsConfirmedAt).toEqual(first.sellerFundsConfirmedAt);
    expect(again.sellerFundsConfirmedById).toBe(seller.id);
    const listingService = new ListingsService(db, {} as any, {} as any, {} as any, notifications as any, {} as any);
    const sale = await db.sale.findUniqueOrThrow({ where: { listingId: l.id } });
    await expect(listingService.confirmVehicleCollectedByBuyer(sale.id, outsider.id)).rejects.toThrow();
    await listingService.confirmVehicleCollectedByBuyer(sale.id, secondBuyer.id);
    await listingService.confirmVehicleCollectedByBuyer(sale.id, secondBuyer.id);
    expect((await db.sale.findUniqueOrThrow({ where: { id: sale.id } })).purchaseStatus).toBe('CHECKS_COMPLETE');
    expect(await db.analyticsEvent.count({ where: { type: 'buyer_vehicle_collected', userId: secondBuyer.id } })).toBe(1);
    await expect(auctions.submitHandoverProof(a.id, outsider.id, { proofPath: a.id + '/synthetic.jpg' })).rejects.toThrow();
    await auctions.submitHandoverProof(a.id, seller.id, { proofPath: a.id + '/synthetic.jpg' });
    await db.user.update({ where: { id: seller.id }, data: { stripeConnectAccountId: 'acct_synthetic_only', stripeConnectOnboardingComplete: true } });
    const processor = { isStripeInTestMode: () => false, issueSellerPayout: jest.fn().mockResolvedValue('tr_synthetic_only') };
    const admin = new AdminService(db, processor as any, email as any, { sendNotification: jest.fn() } as any,
      notifications as any, {} as any, auctions, { hydrateMany: async (rows: any) => rows } as any);
    await Promise.all([admin.approveHandover(a.id), admin.approveHandover(a.id)]);
    expect(processor.issueSellerPayout).toHaveBeenCalledTimes(1);
    expect(processor.issueSellerPayout).toHaveBeenCalledWith('acct_synthetic_only', 10000, 'auction-seller-bonus-' + a.id);
    expect((await db.auction.findUniqueOrThrow({ where: { id: a.id } })).stripePayoutTransferId).toBe('tr_synthetic_only');
  });

  it('concurrent finalisers record one sale, one seller count increment and one end notification', async () => {
    const { l, a } = await fixture();
    await bids.create(buyer.id, { listingId: l.id, amount: 4000 });
    await db.auction.update({ where: { id: a.id }, data: { endTime: new Date(Date.now() - 1000) } });
    const before = (await db.sellerProfile.findUnique({ where: { userId: seller.id } }))?.totalSales ?? 0;
    let unlock!: () => void, locked!: () => void;
    const ready = new Promise<void>(resolve => { locked = resolve; });
    const release = new Promise<void>(resolve => { unlock = resolve; });
    const holder = db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${l.id}, 0))::text`;
      locked(); await release;
    });
    await ready;
    const closing = Promise.all([auctions.closeAuction(a.id), auctions.closeAuction(a.id)]);
    await new Promise(resolve => setTimeout(resolve, 150));
    unlock(); await holder; await closing;
    expect(await db.sale.count({ where: { listingId: l.id } })).toBe(1);
    expect((await db.sellerProfile.findUniqueOrThrow({ where: { userId: seller.id } })).totalSales).toBe(before + 1);
    expect(gateway.broadcastAuctionEnd).toHaveBeenCalledTimes(1);
    expect(notifications.create.mock.calls.filter((c: any[]) => c[0].type === 'AUCTION_WON')).toHaveLength(1);
  });

  it('accepts only one of two simultaneous bids at the same amount', async () => {
    const { l } = await fixture();
    let unlock!: () => void, locked!: () => void;
    const ready = new Promise<void>(resolve => { locked = resolve; });
    const release = new Promise<void>(resolve => { unlock = resolve; });
    const holder = db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${l.id}, 0))`;
      locked(); await release;
    });
    await ready;
    const attempts = Promise.allSettled([bids.create(buyer.id, { listingId: l.id, amount: 4000 }),
      bids.create(secondBuyer.id, { listingId: l.id, amount: 4000 })]);
    await new Promise(resolve => setTimeout(resolve, 150)); unlock(); await holder;
    const results = await attempts;
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(await db.bid.count({ where: { listingId: l.id } })).toBe(1);
  });


  it('supports Buy It Now decline then confirmation without a duplicate sale', async () => {
    const { l, a } = await fixture();
    await db.auction.update({ where: { id: a.id }, data: { buyItNowPrice: 4500 } });
    await expect(auctions.triggerBuyItNow(a.id, outsider.id)).rejects.toThrow();
    await auctions.triggerBuyItNow(a.id, buyer.id);
    await auctions.declineBuyItNow(a.id, seller.id);
    expect((await db.auction.findUniqueOrThrow({ where: { id: a.id } })).buyItNowPendingBuyerId).toBeNull();
    await auctions.triggerBuyItNow(a.id, secondBuyer.id);
    await expect(auctions.confirmBuyItNow(a.id, outsider.id)).rejects.toThrow();
    await auctions.confirmBuyItNow(a.id, seller.id);
    expect(await db.auction.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ status: 'ENDED', winnerId: secondBuyer.id });
    expect(await db.sale.count({ where: { listingId: l.id } })).toBe(1);
    await expect(auctions.confirmBuyItNow(a.id, seller.id)).rejects.toThrow();
    expect(await db.sale.count({ where: { listingId: l.id } })).toBe(1);
  });

  it('admin winner assignment persists a fee-gated sale', async () => {
    const { l, a } = await fixture();
    await auctions.adminAssignWinner(a.id, buyer.id);
    expect(await db.auction.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({
      status: 'ENDED', winnerId: buyer.id, buyerFeePaid: false,
    });
    expect(await db.sale.count({ where: { listingId: l.id } })).toBe(1);
  });

  it('does not accept a queued bid after the auction deadline', async () => {
    const { l, a } = await fixture();
    const end = new Date(Date.now() + 800);
    await db.auction.update({ where: { id: a.id }, data: { endTime: end } });
    let unlock!: () => void, locked!: () => void;
    const ready = new Promise<void>(resolve => { locked = resolve; });
    const release = new Promise<void>(resolve => { unlock = resolve; });
    const holder = db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${l.id}, 0))`;
      locked(); await release;
    });
    await ready;
    const attempt = Promise.allSettled([bids.create(buyer.id, { listingId: l.id, amount: 4000 })]);
    await new Promise(resolve => setTimeout(resolve, 1000)); unlock(); await holder;
    expect((await attempt)[0].status).toBe('rejected');
    expect(await db.bid.count({ where: { listingId: l.id } })).toBe(0);
  });


  it('creates, resumes, edits and deletes a private draft without dealer onboarding', async () => {
    const service = new ListingsService(db, { incrementListings: jest.fn(), decrementListings: jest.fn() } as any,
      { get: (k: string) => k === 'SUPABASE_URL' ? 'https://synthetic-dashboard-qa.supabase.co' : undefined } as any,
      {} as any, notifications as any, {} as any);
    jest.spyOn(service as any, 'geocodeLocation').mockResolvedValue(null);
    jest.spyOn(service as any, 'notifySubmittedForReview').mockResolvedValue(undefined);
    const draft = await service.create({ title: 'Disposable private car', listingType: 'CLASSIFIED',
      price: 5000, location: 'Synthetic QA', make: 'Toyota', model: 'Aygo', year: 2016,
      mileage: 30000, badgeTier: 'BASIC',
      images: ['https://synthetic-dashboard-qa.supabase.co/storage/v1/object/public/listings/' + seller.id + '/vehicle/qa.jpg'],
    } as any, seller.id);
    expect(draft.status).toBe('DRAFT');
    await expect(service.update(draft.id, outsider.id, { title: 'unauthorised' })).rejects.toThrow();
    await service.update(draft.id, seller.id, { description: 'Resumed and edited disposable private listing' });
    expect((await service.findById(draft.id)).description).toContain('Resumed and edited');
    await expect(service.softDelete(draft.id, outsider.id)).rejects.toThrow();
    await service.softDelete(draft.id, seller.id);
    expect((await db.listing.findUniqueOrThrow({ where: { id: draft.id } })).deletedAt).not.toBeNull();
    expect((await db.user.findUniqueOrThrow({ where: { id: seller.id } })).role).toBe('BUYER');
    expect(await db.dealerProfile.findUnique({ where: { userId: seller.id } })).toBeNull();
  });

  it('rejects an incompatible concurrent reserve and Buy It Now edit', async () => {
    const { a } = await fixture('SCHEDULED');
    await db.auction.update({ where: { id: a.id }, data: { buyItNowPrice: 5000 } });
    const results = await Promise.allSettled([
      auctions.adminUpdateScheduledAuction(a.id, { reservePrice: 4500 }),
      auctions.adminUpdateScheduledAuction(a.id, { buyItNowPrice: 4200 }),
    ]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const current = await db.auction.findUniqueOrThrow({ where: { id: a.id } });
    expect(Number(current.reservePrice)).toBeLessThanOrEqual(Number(current.buyItNowPrice));
  });


  it('does not cancel an auction that activated after the seller opened its scheduled view', async () => {
    const { l, a } = await fixture('SCHEDULED');
    const original = auctions.findOne.bind(auctions);
    const staleView = jest.spyOn(auctions, 'findOne').mockImplementationOnce(async (...args: any[]) => {
      const result = await original(args[0], args[1]);
      await db.auction.update({ where: { id: a.id }, data: { status: 'ACTIVE' } });
      return result;
    });
    try {
      await expect(auctions.cancel(a.id, seller.id)).rejects.toThrow();
      expect((await db.auction.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('ACTIVE');
      expect((await db.listing.findUniqueOrThrow({ where: { id: l.id } })).status).toBe('ACTIVE');
    } finally { staleView.mockRestore(); }
  });

});
