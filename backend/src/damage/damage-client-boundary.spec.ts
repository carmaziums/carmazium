import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuctionsController } from '../auctions/auctions.controller';
import { AuctionsService } from '../auctions/auctions.service';
import { HandoverDocumentsService } from '../auctions/handover-documents.service';
import { AuthService } from '../auth/auth.service';
import { PartnerAgreementService } from '../partner-agreement/partner-agreement.service';
import { PrismaService } from '../prisma/prisma.service';
import { ListingsController } from '../listings/listings.controller';
import { SellersService } from '../sellers/sellers.service';
import { WatchlistService } from '../watchlist/watchlist.service';
import { damageCompatibilityCache } from './damage-compatibility-cache';
import { DAMAGE_CLIENT_BOUNDARY_REVISION } from './damage-model-version';

describe('HTTP advert compatibility after existing authorization', () => {
  let app: any;
  const binding = { damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' };
  const auction = { id: 'auction-one', listing: { id: 'listing-one', sellerId: 'owner', ...binding } };
  const auctions = { findOne: jest.fn().mockResolvedValue(auction) };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AuctionsController],
      providers: [
        { provide: AuctionsService, useValue: auctions },
        { provide: HandoverDocumentsService, useValue: {} },
        { provide: AuthService, useValue: { verifySupabaseToken: jest.fn(async token => ({ id: token, role: 'BUYER' })) } },
        { provide: PartnerAgreementService, useValue: { assertAccepted: jest.fn() } },
        { provide: PrismaService, useValue: {
          auction: { findUnique: jest.fn().mockResolvedValue({ deletedAt: null, listing: { sellerId: 'owner' } }) },
          user: { findUnique: jest.fn().mockResolvedValue({ role: 'BUYER' }) },
        } },
      ],
    }).compile();
    app = module.createNestApplication();
    app.use(damageCompatibilityCache);
    await app.init();
  });
  beforeEach(() => auctions.findOne.mockClear());
  afterAll(async () => { await app?.close(); });

  it.each([undefined, 'outsider'])('does not reveal compatibility to an unauthorized reader %j', async actor => {
    const call = request(app.getHttpServer()).get('/auctions/auction-one').set('X-CarMazium-Damage-Schema', '2');
    if (actor) call.set('Authorization', 'Bearer ' + actor);
    expect((await call).status).toBe(403);
    expect(auctions.findOne).not.toHaveBeenCalled();
  });

  it.each([undefined, '1', '3', '2, 2'])('rejects full details for an authorized but incompatible reader %j', async capability => {
    const call = request(app.getHttpServer()).get('/auctions/auction-one').set('Authorization', 'Bearer owner');
    if (capability) call.set('X-CarMazium-Damage-Schema', capability);
    const result = await call;
    expect(result.status).toBe(409);
    expect(result.body).not.toHaveProperty('data');
    expect(result.headers['cache-control']).toBe('private, no-store');
    expect(result.headers.vary).toContain('X-CarMazium-Damage-Schema');
  });

  it('returns full saved binding only after both authorization and capability succeed', async () => {
    expect(DAMAGE_CLIENT_BOUNDARY_REVISION).toBe(1);
    const result = await request(app.getHttpServer()).get('/auctions/auction-one')
      .set('Authorization', 'Bearer owner').set('X-CarMazium-Damage-Schema', '2');
    expect(result.status).toBe(200);
    expect(result.body.data.listing).toMatchObject(binding);
    expect(auctions.findOne).toHaveBeenCalledWith('auction-one', 'owner');
  });
});

describe('obligation actions and watchlist response boundaries', () => {
  const listing = { id: 'listing-one', title: 'Original bike', slug: 'bike', type: 'CLASSIFIED', status: 'SOLD',
    damageSchemaVersion: 2, damageModelId: 'motorcycle-v1', damageRecords: [{ id: 'proof' }], exteriorGrade: 1 };

  it.each(['sold', 'complete-purchase', 'status'])('keeps the %s obligation action available without returning an incompatible advert', async action => {
    const service = {
      recordSale: jest.fn().mockResolvedValue(listing),
      completeRetailSaleAsBuyer: jest.fn().mockResolvedValue(listing),
      updateStatus: jest.fn().mockResolvedValue(listing),
    };
    const controller = new ListingsController(service as any);
    const invoke = (capability?: string) => action === 'sold'
      ? controller.recordSale(listing.id, { soldPrice: 1000 }, { id: 'owner' }, capability)
      : action === 'complete-purchase'
        ? controller.completePurchase(listing.id, { id: 'buyer' }, capability)
        : controller.updateStatus(listing.id, { status: 'SOLD' }, { id: 'owner' }, capability);
    const oldClient = await invoke();
    expect(oldClient.data).toMatchObject({ id: listing.id, status: 'SOLD', damageClientUpgradeRequired: true });
    expect(oldClient.data).not.toHaveProperty('damageRecords');
    expect(oldClient.data).not.toHaveProperty('exteriorGrade');
    expect((await invoke('2')).data).toBe(listing);
    expect(Object.values(service).reduce((count, mock) => count + mock.mock.calls.length, 0)).toBe(2);
    expect(listing.damageRecords).toEqual([{ id: 'proof' }]);
  });

  it.each([undefined, '3'])('does not create a watchlist item or expose its full v2 listing to capability %j', async capability => {
    const prisma = { listing: { findUnique: jest.fn().mockResolvedValue(listing) },
      watchlistItem: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() } };
    await expect(new WatchlistService(prisma as any).add('buyer', listing.id, capability))
      .rejects.toBeInstanceOf(ConflictException);
    expect(prisma.watchlistItem.create).not.toHaveBeenCalled();
  });

  it('preserves watchlist creation for a capable client', async () => {
    const prisma = { listing: { findUnique: jest.fn().mockResolvedValue(listing) },
      watchlistItem: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'saved', listing }) } };
    expect(await new WatchlistService(prisma as any).add('buyer', listing.id, '2')).toEqual({ id: 'saved', listing });
    expect(prisma.watchlistItem.create).toHaveBeenCalledTimes(1);
  });

  it('does not bypass public seller verification with a capability header', async () => {
    const prisma = { user: { findFirst: jest.fn().mockResolvedValue(null) }, listing: { findMany: jest.fn(), count: jest.fn() } };
    await expect(new SellersService(prisma as any).getSellerListings('private-seller', 1, 10, '2'))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.listing.findMany).not.toHaveBeenCalled();
  });
});
