import { partnerPermissionWhere } from '../listings/account-partner-permission';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { SimpleDmsReferralService, signSimpleDmsLink } from './simpledms-referral.service';

const AUCTION = '11111111-1111-4111-8111-111111111111';
const LISTING = '22222222-2222-4222-8222-222222222222';
const KEY = 'local-test-referral-signing-secret-strong-enough';
function validLink(id = AUCTION) {
  const expires = Date.now() + 60_000;
  return {expires: String(expires), sig: signSimpleDmsLink(id, expires, KEY)};
}
function visitValid(service: SimpleDmsReferralService, id = AUCTION) {
  const {expires,sig} = validLink(id);
  return service.visit(id, expires, sig);
}

function harness(overrides: Record<string, string> = {}) {
  const env = {
    PARTNER_API_SIMPLEDMS_LISTING_IDS: LISTING,
    PARTNER_API_ENABLED: 'true',
    PARTNER_API_SIMPLEDMS_ENABLED: 'true',
    PARTNER_API_SIMPLEDMS_PRODUCTION_APPROVED: 'true',
    PARTNER_API_SIMPLEDMS_REFERRALS_ENABLED: 'true',
    PARTNER_API_REFERRAL_SIGNING_SECRET: KEY,
    ...overrides,
  };
  const config: any = { get: (name: string) => env[name] };
  const prisma: any = {
    auction: {
      findFirst: jest.fn().mockResolvedValue({ id: AUCTION }),
      findUnique: jest.fn().mockResolvedValue({ id: AUCTION, listingId: LISTING }),
      findMany: jest.fn().mockResolvedValue([{
        id: AUCTION, listingId: LISTING, winnerId: 'dealer-1', buyerFeePaid: true,
        sellerBonusReleased: true, buyerRefusedAt: null, status: 'ENDED',
      }]),
    },
    analyticsEvent: {
      create: jest.fn().mockResolvedValue({ id: 'record-1' }),
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn().mockResolvedValue([]),
    },
    user: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'dealer-1', role: 'DEALER', deletedAt: null, createdAt: new Date(),
      }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    dealerProfile: { findUnique: jest.fn().mockResolvedValue(null) },
    dealerStaff: { findFirst: jest.fn().mockResolvedValue(null) },
    bid: { findMany: jest.fn().mockResolvedValue([]) },
    sale: { findMany: jest.fn().mockResolvedValue([]) },
  };
  return { service: new SimpleDmsReferralService(prisma, config), prisma };
}

describe('SimpleDmsReferralService security and attribution', () => {
  it.each(['', 'false', 'true'])('enforces account-disclosure approval on signed links (%s)', async flag => {
    const {service, prisma} = harness({PARTNER_API_SIMPLEDMS_ACCOUNT_TERMS_APPROVED: flag});
    await visitValid(service);
    expect(prisma.auction.findFirst.mock.calls[0][0].where.listing.is).toMatchObject(partnerPermissionWhere(flag === 'true'));
  });
  it('never generates referrals when partner access is disabled', async () => {
    const { service } = harness({ PARTNER_API_SIMPLEDMS_REFERRALS_ENABLED: 'false' });
    await expect(visitValid(service)).rejects.toThrow(NotFoundException);
  });

  it('keeps signed referrals disabled without final production approval even with other flags active', async () => {
    const { service } = harness({ PARTNER_API_SIMPLEDMS_PRODUCTION_APPROVED: 'false' });
    await expect(visitValid(service)).rejects.toThrow(NotFoundException);
    const { service: unset } = harness({ PARTNER_API_SIMPLEDMS_PRODUCTION_APPROVED: '' });
    await expect(visitValid(unset)).rejects.toThrow(NotFoundException);
  });

  it('only redirects valid approved live auction records to the fixed CarMazium site', async () => {
    const { service, prisma } = harness();
    const url = new URL(await visitValid(service));
    expect(url.origin).toBe('https://carmazium.com');
    expect(url.pathname).toBe('/auctions/live/' + AUCTION);
    expect(url.searchParams.get('utm_source')).toBe('simpledms');
    expect(url.searchParams.get('partner_ref')).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(prisma.auction.findFirst.mock.calls[0][0].where).toMatchObject({
      status: 'ACTIVE', deletedAt: null,
      listing: { is: { type: 'AUCTION', status: 'ACTIVE', deletedAt: null, partnerDistributionAcceptedAt: { not: null } } },
    });
    await expect(visitValid(service, 'https://evil.example')).rejects.toThrow(NotFoundException);
    expect(prisma.analyticsEvent.create.mock.calls[0][0].data).toEqual({
      type: 'partner_simpledms_redirect', payload: { auctionId: AUCTION },
    });
  });

  it('revocation or legacy NULL acknowledgement denies existing signed redirect before any analytics event', async () => {
    const {service, prisma} = harness();
    prisma.auction.findFirst.mockResolvedValue(null); // withdrawn, unacknowledged or otherwise ineligible
    await expect(visitValid(service)).rejects.toThrow(NotFoundException);
    expect(prisma.auction.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.auction.findFirst.mock.calls[0][0].where.listing.is.partnerDistributionAcceptedAt)
      .toEqual({ not: null });
    expect(prisma.analyticsEvent.create).not.toHaveBeenCalled();
  });

  it('rejects unsigned, tampered and expired publicly guessed referral URLs', async () => {
    const {service, prisma} = harness();
    const {expires, sig} = validLink();
    await expect(service.visit(AUCTION, '', '')).rejects.toThrow(BadRequestException);
    await expect(service.visit(AUCTION, expires, sig.slice(0, -1) + 'x')).rejects.toThrow(BadRequestException);
    const old = Date.now() - 1000;
    await expect(service.visit(AUCTION, String(old), signSimpleDmsLink(AUCTION, old, KEY)))
      .rejects.toThrow(BadRequestException);
    expect(prisma.auction.findFirst).not.toHaveBeenCalled();
  });

  it('rejects spoofed, expired, and non-dealer claims without storing user events', async () => {
    const { service, prisma } = harness();
    const url = new URL(await visitValid(service));
    const signed = url.searchParams.get('partner_ref')!;
    await expect(service.claim('dealer-1', 'BUYER', signed)).rejects.toThrow(ForbiddenException);
    await expect(service.claim('dealer-1', 'DEALER', signed + 'bad')).rejects.toThrow(BadRequestException);
    expect(prisma.analyticsEvent.create).toHaveBeenCalledTimes(1); // redirect only
  });

  it('rejects expired but otherwise correctly signed tokens', async () => {
    const { createHmac } = await import('node:crypto');
    const { service } = harness();
    const payload = Buffer.from(JSON.stringify({
      partner: 'simpledms', auctionId: AUCTION, iat: Date.now() - 8 * 86400_000,
    })).toString('base64url');
    const sig = createHmac('sha256', KEY).update(payload).digest('base64url');
    await expect(service.claim('dealer-1', 'DEALER', payload + '.' + sig))
      .rejects.toThrow(BadRequestException);
  });

  it('records a genuine authenticated dealer referral once and returns no PII', async () => {
    const { service, prisma } = harness();
    const url = new URL(await visitValid(service));
    const token = url.searchParams.get('partner_ref')!;
    const claim = await service.claim('dealer-1', 'DEALER', token);
    expect(claim).toEqual({ attributed: true });
    const event = prisma.analyticsEvent.create.mock.calls[1][0].data;
    expect(event.type).toBe('partner_simpledms_claim');
    expect(event.userId).toBe('dealer-1');
    expect(event.payload).toMatchObject({
      partner: 'simpledms', auctionId: AUCTION, listingId: LISTING, buyerId: 'dealer-1',
    });
    prisma.analyticsEvent.findFirst.mockResolvedValue({ id: 'already-claimed' });
    expect(await service.claim('dealer-1', 'DEALER', token)).toEqual({ attributed: true });
    expect(prisma.analyticsEvent.create).toHaveBeenCalledTimes(2);
  });

  it('counts real valid bids and handover-approved sales but not unresolved sales', async () => {
    const { service, prisma } = harness();
    const visited = new Date(Date.now() - 1000).toISOString();
    prisma.analyticsEvent.findMany.mockResolvedValue([{
      userId: 'dealer-1', createdAt: new Date(),
      payload: { partner: 'simpledms', auctionId: AUCTION,
        listingId: LISTING, buyerId: 'dealer-1', clickedAt: visited },
    }]);
    prisma.user.findMany.mockResolvedValue([{
      id: 'dealer-1', createdAt: new Date(visited),
    }]);
    prisma.bid.findMany.mockResolvedValue([
      { id: 'bid-1', bidderId: 'dealer-1', listingId: LISTING, createdAt: new Date() },
    ]);
    prisma.sale.findMany.mockResolvedValue([
      { id: 'sale-1', buyerId: 'dealer-1', listingId: LISTING, createdAt: new Date() },
    ]);
    const success = await service.report();
    expect(success).toMatchObject({
      taggedRedirects: 1, attributedDealers: 1,
      newDealerAccounts: 1, bids: 1, completedPurchases: 1,
    });
    prisma.auction.findMany.mockResolvedValue([{
      id: AUCTION, listingId: LISTING, winnerId: 'dealer-1', buyerFeePaid: true,
      sellerBonusReleased: false, buyerRefusedAt: null, status: 'ENDED',
    }]);
    const pending = await service.report();
    expect(pending.completedPurchases).toBe(0);

    // A sale row on the same listing is not proof the referred business won.
    prisma.auction.findMany.mockResolvedValue([{
      id: AUCTION, listingId: LISTING, winnerId: 'other-dealer',
      buyerFeePaid: true, sellerBonusReleased: true,
      buyerRefusedAt: null, status: 'ENDED',
    }]);
    const wrongWinner = await service.report();
    expect(wrongWinner.bids).toBe(1); // legitimate referred bid still counted
    expect(wrongWinner.completedPurchases).toBe(0);
  });
});


it('restricts signed redirects and rejects claims after inventory approval is removed', async () => {
 const {service,prisma}=harness();
 const url=new URL(await visitValid(service));
 expect(prisma.auction.findFirst.mock.calls[0][0].where.listingId).toEqual({in:[LISTING]});
 const removed=harness({PARTNER_API_SIMPLEDMS_LISTING_IDS:''});
 await expect(removed.service.claim('dealer-1','DEALER',url.searchParams.get('partner_ref')!)).rejects.toThrow(NotFoundException);
 expect(removed.prisma.analyticsEvent.create).not.toHaveBeenCalled();
});
