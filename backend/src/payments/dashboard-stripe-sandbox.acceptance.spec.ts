import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from './payments.service';

const sandbox = process.env.DASHBOARD_STRIPE_SANDBOX_TEST === '1' ? describe : describe.skip;

// Opt-in only: real Stripe TEST API, disposable local database, no customer data.
// Run with the approved test-key file path, never a live key or production DB.
sandbox('dashboard buyer fee with Stripe sandbox', () => {
  let db: PrismaService, stripe: Stripe, payments: PaymentsService;
  let seller: any, buyer: any, outsider: any, listing: any, auction: any;
  let customerId: string | undefined, intentId: string | undefined;
  const notifications = { create: jest.fn().mockResolvedValue({}) };
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL || '');
    if (url.hostname !== '127.0.0.1' || !url.pathname.startsWith('/carmazium_damage_qa'))
      throw new Error('Disposable local database required');
    const key = readFileSync(process.env.DASHBOARD_STRIPE_TEST_KEY_FILE!, 'utf8').trim();
    if (!key.startsWith('sk_test_')) throw new Error('Stripe test key required');
    stripe = new Stripe(key, { apiVersion: '2026-02-25.clover' });
    if ((await stripe.accounts.retrieve()).id !== process.env.DASHBOARD_STRIPE_TEST_ACCOUNT)
      throw new Error('Unexpected Stripe sandbox account');
    db = new PrismaService();
    const user = (role: any) => db.user.create({ data: {
      role, email: 'dashboard-stripe-' + randomUUID() + '@invalid.example', passwordHash: 'synthetic-only',
    } });
    seller = await user('BUYER'); buyer = await user('DEALER'); outsider = await user('BUYER');
    await db.dealerProfile.create({ data: { userId: buyer.id, companyName: 'Disposable Stripe audit', vatNumber: randomUUID(), isVerified: true } });
    listing = await db.listing.create({ data: { sellerId: seller.id, title: 'Disposable Stripe auction', slug: 'stripe-audit-' + randomUUID(), type: 'AUCTION', status: 'SOLD', price: 5000, location: 'Synthetic QA' } });
    auction = await db.auction.create({ data: { listingId: listing.id, status: 'ENDED', startTime: new Date(Date.now()-86400000), endTime: new Date(Date.now()-1000), wonAt: new Date(Date.now()-1000), winnerId: buyer.id, reservePrice: 4000, startingBid: 3500, minIncrement: 100, winningBidAmount: 4500 } });
    const config = { get: (k: string) => k === 'STRIPE_SECRET_KEY' ? key : undefined };
    payments = new PaymentsService(db, config as any, {} as any, notifications as any, {} as any,
      { get: () => ({ applyPurchaseGrantToAuctionIfEligible: async () => false }) } as any);
  }, 30000);
  afterAll(async () => {
    // Remove only this run's synthetic processor customer. Fee/refund evidence remains.
    if (stripe && customerId) await stripe.customers.del(customerId);
    if (db) await db.$disconnect();
  }, 30000);

  it('charges the server fee, reconciles retries once, blocks outsiders, and refunds once', async () => {
    await expect(payments.createPaymentSheet(listing.id, outsider.id, 125, 'COMMISSION')).rejects.toThrow();
    const sheet = await payments.createPaymentSheet(listing.id, buyer.id, 1, 'COMMISSION');
    customerId = sheet.customerId;
    const pending = await db.transaction.findUniqueOrThrow({ where: { id: sheet.transactionId } });
    intentId = pending.stripePaymentId!;
    const initial = await stripe.paymentIntents.retrieve(intentId);
    expect(initial.livemode).toBe(false);
    expect(initial.amount).toBe(12500);
    expect(initial.currency).toBe('gbp');
    expect(Number(pending.amount)).toBe(125);
    await expect(payments.reconcileAuctionFeeIntent(pending.id, outsider.id)).rejects.toThrow();
    expect((await payments.reconcileAuctionFeeIntent(pending.id, buyer.id)).applied).toBe(false);
    const paid = await stripe.paymentIntents.confirm(intentId, { payment_method: 'pm_card_visa', return_url: 'https://example.invalid/dashboard-audit' });
    expect(paid.livemode).toBe(false);
    expect(paid.status).toBe('succeeded');
    const first = await payments.reconcileAuctionFeeIntent(pending.id, buyer.id);
    const retry = await payments.reconcileAuctionFeeIntent(pending.id, buyer.id);
    expect(first.applied).toBe(true); expect(retry.applied).toBe(true);
    expect(await db.transaction.count({ where: { listingId: listing.id, status: 'COMPLETED' } })).toBe(1);
    expect((await db.auction.findUniqueOrThrow({ where: { id: auction.id } })).buyerFeeTransactionId).toBe(pending.id);
    await expect(payments.createPaymentSheet(listing.id, buyer.id, 125, 'COMMISSION')).rejects.toThrow();
    await payments.issueFullRefundForAuctionCancellation(auction.id);
    await payments.issueFullRefundForAuctionCancellation(auction.id);
    const refunds = await stripe.refunds.list({ payment_intent: intentId });
    expect(refunds.data).toHaveLength(1);
    expect(refunds.data[0].amount).toBe(12500);
    expect(refunds.data[0].status).toBe('succeeded');
    console.log('STRIPE_SANDBOX_FEE_AND_REFUND_PASS', JSON.stringify({ livemode: paid.livemode, amountPence: paid.amount, refundCount: refunds.data.length, refundedPence: refunds.data[0].amount }));
  }, 60000);
});
