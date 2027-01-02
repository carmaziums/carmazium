import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ListingsService } from '../listings/listings.service';
import { SellersService } from '../sellers/sellers.service';
import { AuctionsService } from '../auctions/auctions.service';
import { WatchlistService } from '../watchlist/watchlist.service';

const integration = process.env.DAMAGE_POSTGRES_TEST === '1' ? describe : describe.skip;

/** Actual PostgreSQL predicates and pagination; never use a shared/customer database. */
integration('damage client compatibility query boundaries in disposable PostgreSQL', () => {
  let prisma: PrismaService;
  let listings: ListingsService;
  let sellers: SellersService;
  let auctions: AuctionsService;
  let watchlist: WatchlistService;
  const runKey = 'compat' + randomUUID().replace(/-/g, '');
  const users: string[] = [];
  const allListings: string[] = [];
  const retail: string[] = [];
  const active: string[] = [];
  const scheduled: string[] = [];
  const bindings = [
    { damageSchemaVersion: null, damageModelId: null },
    { damageSchemaVersion: 1, damageModelId: null },
    { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' },
    { damageSchemaVersion: 2, damageModelId: null },
    { damageSchemaVersion: 99, damageModelId: 'future-v9' },
    { damageSchemaVersion: 2, damageModelId: 'future-v9' },
  ];

  beforeAll(async () => {
    const disposableUrls = new Set([
      'postgresql://postgres@127.0.0.1:5432/carmazium_damage_qa',
      // Existing backend-fly.yml PostgreSQL service; synthetic CI credentials.
      'postgresql://qa:qa_isolated_only@127.0.0.1:5432/carmazium_damage_qa?schema=public',
    ]);
    if (!disposableUrls.has(process.env.DATABASE_URL ?? '')) {
      throw new Error('Compatibility rehearsal requires the exact disposable loopback database.');
    }
    prisma = new PrismaService();
    await prisma.$connect();
    for (const name of ['retail-seller', 'trade-seller', 'buyer']) {
      const user = await prisma.user.create({ data: {
        email: name + '-' + runKey + '@invalid.example', passwordHash: 'synthetic', role: 'SELLER',
        isEmailVerified: true, showPublicProfile: true,
      } });
      users.push(user.id);
    }
    const now = Date.now();
    for (const [family, ids] of [['retail', retail], ['active', active], ['scheduled', scheduled]] as const) {
      for (let index = 0; index < bindings.length; index++) {
        const listing = await prisma.listing.create({ data: {
          title: runKey + '-' + family + '-' + index, slug: runKey + '-' + family + '-' + index,
          sellerId: family === 'retail' ? users[0] : users[1],
          type: family === 'retail' ? 'CLASSIFIED' : 'AUCTION', status: 'ACTIVE',
          price: 1000 + index, images: [], videoUrls: [], make: runKey, model: 'Synthetic',
          vehicleType: 'MOTORCYCLE', bodyType: null,
          createdAt: new Date(Date.UTC(2040, 0, index + 1)),
          isFeatured: family === 'retail', featuredUntil: new Date(Date.UTC(2041, 0, index + 1)),
          ...bindings[index],
        } });
        ids.push(listing.id);
        allListings.push(listing.id);
        await prisma.watchlistItem.create({ data: { userId: users[2], listingId: listing.id,
          createdAt: new Date(Date.UTC(2040, 0, index + 1)) } });
        if (family !== 'retail') await prisma.auction.create({ data: {
          listingId: listing.id, status: family === 'active' ? 'ACTIVE' : 'SCHEDULED',
          startTime: new Date(now + (family === 'active' ? -3600000 : 86400000) - index * 60000),
          endTime: new Date(now + 172800000 - index * 60000), reservePrice: 1000,
          startingBid: 500, minIncrement: 100,
        } });
      }
    }
    listings = new ListingsService(prisma, {} as any, { get: () => undefined } as any, {} as any, {} as any, {} as any);
    sellers = new SellersService(prisma);
    // Other integration suites retain valid scheduled auctions in this shared
    // disposable database. Scope this suite's reads to every fixture binding,
    // including unsupported ones, before real SQL filtering/pagination/count.
    // Keep the service's predicate, orderBy, skip and take unchanged.
    const fixtureAuctions = prisma.$extends({ query: { auction: {
      findMany: ({ args, query }) => query({ ...args, where: {
        AND: [args.where ?? {}, { listingId: { in: allListings } }],
      } }),
      count: ({ args, query }) => query({ ...args, where: {
        AND: [args.where ?? {}, { listingId: { in: allListings } }],
      } }),
    } } });
    auctions = new AuctionsService(fixtureAuctions as unknown as PrismaService, {} as any, {} as any, {} as any, {} as any,
      { hydrateMany: async rows => rows } as any, {} as any);
    watchlist = new WatchlistService(prisma);
  }, 30000);

  afterAll(async () => {
    if (!prisma) return;
    if (users.length) {
      await prisma.watchlistItem.deleteMany({ where: { userId: { in: users } } });
      await prisma.auction.deleteMany({ where: { listingId: { in: allListings } } });
      await prisma.listing.deleteMany({ where: { id: { in: allListings } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
    await prisma.$disconnect();
  }, 30000);

  it.each([undefined, '2', '99'])('filters public rows before page/count for capability %j', async capability => {
    const expected = capability === '2' ? [3, 2, 1, 0] : [1, 0];
    const result = await listings.findAll({ search: runKey, page: 2, limit: 1 } as any, capability);
    expect(result.total).toBe(expected.length);
    expect(result.data.map(row => row.id)).toEqual([retail[expected[1]]]);
    const own = await listings.findMyListings(users[0], { page: 2, limit: 1 } as any, capability);
    expect(own.total).toBe(expected.length);
    expect(own.data.map(row => row.id)).toEqual([retail[expected[1]]]);
    const seller = await sellers.getSellerListings(users[0], 2, 1, capability);
    expect(seller.total).toBe(expected.length);
    expect(seller.data.map(row => row.id)).toEqual([retail[expected[1]]]);
    expect(seller.data[0]).toHaveProperty('damageSchemaVersion');
    expect(seller.data[0]).toHaveProperty('damageModelId');
  });

  it.each([undefined, '2'])('filters featured rows before its limit for capability %j', async capability => {
    const expected = capability === '2' ? [3, 2] : [1, 0];
    expect((await listings.getFeaturedListings(2, capability)).map(row => row.id))
      .toEqual(expected.map(index => retail[index]));
  });

  it.each([undefined, '2', '99'])('filters active/scheduled auction relation queries for capability %j', async capability => {
    const expected = capability === '2' ? [3, 2, 1, 0] : [1, 0];
    const live = (await auctions.findAllActive(capability)).filter(row => active.includes(row.listingId));
    expect(live.map(row => row.listingId)).toEqual(expected.map(index => active[index]));
    const upcoming = await auctions.findAllScheduled(2, 1, capability);
    expect(upcoming.total).toBe(expected.length);
    expect(upcoming.data.map(row => row.listingId)).toEqual([scheduled[expected[1]]]);
  });

  it.each([undefined, '2', '99'])('filters saved cards before pagination and matching counts for capability %j', async capability => {
    const expected = capability === '2' ? [3, 2, 1, 0] : [1, 0];
    const saved = await watchlist.findAll(users[2], 2, 1, true, capability);
    expect(saved.total).toBe(expected.length);
    expect(saved.data.map(row => row.listingId)).toEqual([retail[expected[1]]]);
    const shortlist = await watchlist.findAuctionShortlist(users[2], 2, 1, true, capability);
    expect(shortlist.total).toBe(expected.length);
    expect(shortlist.data.map(row => row.listingId)).toEqual([active[expected[1]]]);
    expect(await watchlist.getCount(users[2], capability)).toBe(expected.length * 3);
    expect(saved.data[0].listing).toHaveProperty('damageModelId');
  });

  it('does not filter seller auction management and its handover obligations', async () => {
    const result = await auctions.findMyAuctions(users[1], 1, 50);
    expect(result.total).toBe(12);
    expect(result.data.map(row => row.listingId).sort()).toEqual([...active, ...scheduled].sort());
    expect(result.data.some(row => row.listing.damageSchemaVersion === 2)).toBe(true);
    expect(result.data.some(row => row.listing.damageSchemaVersion === 99)).toBe(true);
  });
});
