import { NotificationsService } from '../notifications/notifications.service';
import { ServiceJobAlertsService } from './service-job-alerts.service';
import { eligibleJobProviderWhere } from './service-job-alert-eligibility';
import { dealerServiceEligibilityWhere } from './dealer-service-eligibility';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { ServicesService } from './services.service';
import { ServiceOperationsService } from './service-operations.service';
import { ServicesLifecycleService } from './services-lifecycle.service';
import { TradeTeamService } from './trade-team.service';

const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
integration('TradeXchange: real PostgreSQL transactions, synthetic Stripe only', () => {
  let db: PrismaService, service: ServicesService, stripe: any, payments: any;
  let customer: any, providerUser: any, provider: any, outsider: any;
  const notify = { create: jest.fn().mockResolvedValue({}) };
  const email = { sendBrandedEmail: jest.fn().mockResolvedValue({}) };
  const config = { get: (key: string) => key === 'FRONTEND_URL' ? 'https://synthetic.invalid' : undefined };
  beforeAll(async () => {
    const database = new URL(process.env.DATABASE_URL || 'invalid:');
    if (!['postgres:', 'postgresql:'].includes(database.protocol) || database.hostname !== '127.0.0.1' || database.port !== '5432'
      || !['/carmazium_damage_qa', '/carmazium_damage_qa_payment_recovery_20261205', '/carmazium_damage_qa_refund_failure_20261205'].includes(database.pathname)) throw new Error('Exact disposable CI Postgres database only.');
    db = new PrismaService();
    const caseSchema = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20260913_trade_exchange_admin_operations.sql'), 'utf8');
    await db.$executeRawUnsafe(caseSchema.slice(caseSchema.indexOf('CREATE TABLE'), caseSchema.indexOf('CREATE INDEX')));
    // Match the isolated settlement HTTP fixture's additive case-entry evidence schema.
    await db.$executeRawUnsafe('ALTER TABLE service_case_entries ADD COLUMN IF NOT EXISTS "storagePath" text, ADD COLUMN IF NOT EXISTS "evidenceType" text, ADD COLUMN IF NOT EXISTS "evidenceStatus" text, ADD COLUMN IF NOT EXISTS "evidenceIssuer" text, ADD COLUMN IF NOT EXISTS "evidenceReference" text, ADD COLUMN IF NOT EXISTS "evidenceValidFrom" timestamp(3), ADD COLUMN IF NOT EXISTS "evidenceExpiresAt" timestamp(3), ADD COLUMN IF NOT EXISTS "evidenceReviewedAt" timestamp(3), ADD COLUMN IF NOT EXISTS "evidenceReviewedById" text, ADD COLUMN IF NOT EXISTS "evidenceReviewNote" text');
    const baseline = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20260919_tradexchange_admin_disputes_reviews_ops.sql'), 'utf8');
    await db.$executeRawUnsafe(baseline.slice(0, baseline.indexOf('create index')));
    await db.$executeRawUnsafe('ALTER TABLE service_jobs DROP CONSTRAINT IF EXISTS service_jobs_purchase_source_service_type');
    const migration = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20261107_tradexchange_audit_settlement_and_job_changes.sql'), 'utf8');
    for (const statement of migration.split(';').filter(s => s.trim())) await db.$executeRawUnsafe(statement);
    const id = randomUUID();
    customer = await db.user.create({ data: { email: `trade-c-${id}@invalid.example`, passwordHash: 'synthetic', role: 'BUYER' } });
    providerUser = await db.user.create({ data: { email: `trade-p-${id}@invalid.example`, passwordHash: 'synthetic', role: 'DEALER', stripeConnectAccountId: 'acct_synthetic_' + id, stripeConnectOnboardingComplete: true } });
    const dealer = await db.dealerProfile.create({ data: { userId: providerUser.id, companyName: 'Synthetic service test', vatNumber: 'SYNTHETIC-' + id, isVerified: true } });
    const kyc = await db.dealerKyc.create({ data: {
        dealerProfileId: dealer.id, companyHouseName: 'Synthetic service test', representativeName: 'Synthetic owner', representativePosition: 'Owner',
        vatNumber: 'SYNTHETIC-' + id, companyRegistrationNumber: 'SYNTHETIC', personOfSignificantControl: 'Synthetic owner', directorName: 'Synthetic owner',
        businessWebsite: 'https://synthetic.invalid', businessRegisteredAddress: 'Synthetic CI only', status: 'APPROVED', stripeChargedAt: new Date(),
      } });
    outsider = await db.user.create({ data: { email: `trade-o-${id}@invalid.example`, passwordHash: 'synthetic', role: 'BUYER' } });
    provider = await db.contractorProfile.create({ data: { userId: providerUser.id, businessName: 'Synthetic Trade QA', serviceTypes: ['DELIVERY','INSPECTION'], certifications: [] } });
    for (const serviceType of ['DELIVERY', 'INSPECTION'] as const) await db.contractorCapability.create({ data: { contractorId: provider.id, serviceType, status: 'APPROVED', verificationStatus: 'VERIFIED', verificationExpiresAt: new Date(Date.now()+86400000), jobNationwide: true } });
  }, 30000);
  afterAll(async () => { if (db) await db.$disconnect(); });
  beforeEach(() => {
    jest.clearAllMocks();
    stripe = {
      checkout: { sessions: { retrieve: jest.fn(), expire: jest.fn().mockResolvedValue({ status: 'expired' }), create: jest.fn().mockResolvedValue({ id: `cs_${randomUUID()}`, url: 'https://synthetic.invalid/checkout' }) } },
      paymentIntents: { retrieve: jest.fn().mockResolvedValue({ latest_charge: 'ch_synthetic' }) },
      transfers: { create: jest.fn().mockImplementation(async (args: any) => ({ id: `tr_${randomUUID()}`, ...args })), retrieve: jest.fn(), createReversal: jest.fn().mockResolvedValue({ id: 'trr_synthetic' }) },
      refunds: { create: jest.fn().mockImplementation(async (args: any) => ({ id: `re_${randomUUID()}`, status: 'succeeded', ...args })), retrieve: jest.fn() },
      disputes: { retrieve: jest.fn() },
    };
    payments = { getStripeClient: async () => stripe, refreshConnectAccountReadiness: jest.fn().mockResolvedValue({ ready: true, accountId: providerUser.stripeConnectAccountId }) };
    service = new ServicesService(db, notify as any, email as any, payments as any, config as any);
  });
  it('gates dealer work on KYC, confirmed £1 payment and the relevant opt-out in real PostgreSQL', async () => {
    const dealer = await db.dealerProfile.findUniqueOrThrow({ where: { userId: providerUser.id } });
    const cap = await db.contractorCapability.findUniqueOrThrow({ where: { contractorId_serviceType: { contractorId: provider.id, serviceType: 'INSPECTION' } } });
    const kyc = await db.dealerKyc.findUniqueOrThrow({ where: { dealerProfileId: dealer.id } });
    const eligible = () => db.contractorCapability.findMany({ where: { id: cap.id, AND: [dealerServiceEligibilityWhere()] } });
    try {
      expect(dealer).toMatchObject({ financeOffered: true, warrantyOffered: true, deliveryServicesEnabled: true, inspectionServicesEnabled: true });
      await db.dealerKyc.update({ where: { id: kyc.id }, data: { status: 'PENDING', stripeChargedAt: null } });
      expect(await eligible()).toEqual([]);
      await db.dealerKyc.update({ where: { id: kyc.id }, data: { status: 'APPROVED' } });
      expect(await eligible()).toEqual([]);
      await db.dealerKyc.update({ where: { id: kyc.id }, data: { stripeChargedAt: new Date() } });
      expect(await eligible()).toHaveLength(1);
      for (const field of ['paymentReference', 'paymentScreenshot']) {
        await db.dealerKyc.update({ where: { id: kyc.id }, data: { stripeChargedAt: null, documentStatuses: { [field]: { status: 'APPROVED' } } } });
        expect(await eligible()).toHaveLength(1);
        await db.dealerKyc.update({ where: { id: kyc.id }, data: { documentStatuses: { [field]: { status: 'PENDING' } } } });
        expect(await eligible()).toEqual([]);
      }
      await db.dealerKyc.update({ where: { id: kyc.id }, data: { stripeChargedAt: new Date('2020-01-01T00:00:00Z'), documentStatuses: {} } });
      expect(await eligible()).toHaveLength(1);
      await db.dealerProfile.update({ where: { id: dealer.id }, data: { inspectionServicesEnabled: false } });
      expect(await eligible()).toEqual([]);
      await db.user.update({ where: { id: providerUser.id }, data: { role: 'CONTRACTOR' } });
      expect(await eligible()).toEqual([]);
    } finally {
      await db.dealerKyc.update({ where: { id: kyc.id }, data: { status: 'APPROVED', stripeChargedAt: new Date(), documentStatuses: {} } });
      await db.dealerProfile.update({ where: { id: dealer.id }, data: { inspectionServicesEnabled: true } });
      await db.user.update({ where: { id: providerUser.id }, data: { role: 'DEALER' } });
    }
  });

  it('posts a job, receives competing quotes, accepts one and completes synthetic payment and payout', async () => {
    const secondUser = await db.user.create({data:{email:`trade-second-${randomUUID()}@invalid.example`,passwordHash:'synthetic',role:'CONTRACTOR',stripeConnectAccountId:'acct_synthetic_second_' + randomUUID(),stripeConnectOnboardingComplete:true}});
    const second = await db.contractorProfile.create({data:{userId:secondUser.id,businessName:'Synthetic competitor',serviceTypes:['DELIVERY'],certifications:[]}});
    await db.contractorCapability.create({data:{contractorId:second.id,serviceType:'DELIVERY',status:'APPROVED',verificationStatus:'VERIFIED',verificationExpiresAt:new Date(Date.now()+86400000),jobNationwide:true}});
    const posted = await service.createJob(customer.id,{serviceType:'DELIVERY',title:'Synthetic CI lifecycle only',pickupPostcode:'B1 1AA',deliveryPostcode:'B2 2BB',vehicles:[{notes:'Synthetic disposable test, no real vehicle'}]});
    const match = () => db.contractorCapability.findMany({where:eligibleJobProviderWhere(posted)});
    expect((await match()).map(x=>x.contractorId)).toEqual(expect.arrayContaining([provider.id,second.id]));
    const dealer = await db.dealerProfile.findUniqueOrThrow({where:{userId:providerUser.id}});
    try {
      await db.dealerProfile.update({where:{id:dealer.id},data:{deliveryServicesEnabled:false}});
      expect((await match()).map(x=>x.contractorId)).not.toContain(provider.id);
    } finally { await db.dealerProfile.update({where:{id:dealer.id},data:{deliveryServicesEnabled:true}}); }
    const gateway={sendNotification:jest.fn(),isUserConnected:()=>true};
    const realNotifications=new NotificationsService(db,{get:()=>gateway} as any,email as any);
    const alerts=new ServiceJobAlertsService(db,realNotifications);
    const previous=process.env.NOTIFICATION_EMAILS_ENABLED;process.env.NOTIFICATION_EMAILS_ENABLED='true';
    try {
      await Promise.all([alerts.forJob(posted.id),alerts.forJob(posted.id)]);
      const notices=await db.notification.findMany({where:{entityId:posted.id,type:'SERVICE_JOB_AVAILABLE'}});
      expect(notices.filter(x=>x.userId===providerUser.id)).toHaveLength(1);
      expect(notices.filter(x=>x.userId===secondUser.id)).toHaveLength(1);
      expect(notices.some(x=>x.userId===customer.id)).toBe(false);
      expect(notices.every(x=>(x.data as any)._email.state==='pending')).toBe(true);
      const claimed=await (realNotifications as any).claimEmailBatch();
      const ownClaim=claimed.find((x:any)=>x.id===notices.find(n=>n.userId===providerUser.id)?.id);
      expect(ownClaim.entityId).toBe(posted.id);
      await (realNotifications as any).deliverClaimedEmail(ownClaim);
      expect((await db.notification.findUniqueOrThrow({where:{id:ownClaim.id}})).data).toMatchObject({_email:{state:'sent'}});
    } finally { if(previous===undefined)delete process.env.NOTIFICATION_EMAILS_ENABLED;else process.env.NOTIFICATION_EMAILS_ENABLED=previous; }
    const a=await service.upsertQuote(provider.id,['DELIVERY'],providerUser.id,posted.id,{amountPence:10000});
    const b=await service.upsertQuote(second.id,['DELIVERY'],secondUser.id,posted.id,{amountPence:9000});
    expect(await db.serviceQuote.count({where:{jobId:posted.id,status:'ACTIVE'}})).toBe(2);
    await expect(service.acceptQuote(outsider.id,posted.id,b.id)).rejects.toThrow();
    expect(await service.acceptQuote(customer.id,posted.id,b.id)).toEqual({checkoutUrl:'https://synthetic.invalid/checkout'});
    let after=await current(posted.id);
    expect(after.status).toBe('ACCEPTED');expect(after.payment).toMatchObject({grossPence:9000,platformFeePence:810,contractorPence:8190,status:'PENDING'});
    expect((await db.serviceQuote.findUniqueOrThrow({where:{id:a.id}})).status).toBe('DECLINED');
    await expect(service.startJob(second.id,posted.id)).rejects.toThrow();
    await service.markPaid(posted.id,after.payment!.id,`pi_synthetic_${randomUUID()}`);
    await service.startJob(second.id,posted.id);await service.completeJob(second.id,posted.id);
    await service.confirmCompletion(customer.id,posted.id);
    after=await current(posted.id);expect(after.status).toBe('RELEASED');expect(after.payment!.status).toBe('RELEASED');
    expect(stripe.transfers.create.mock.calls[0][0].amount).toBe(8190);
  });

  async function job(status: any = 'COMPLETED') {
    const j = await db.serviceJob.create({ data: { customerId: customer.id, contractorId: provider.id, serviceType: 'DELIVERY', title: 'Synthetic audit job', status, pickupPostcode: 'B1 1AA', deliveryPostcode: 'B2 2BB', workPostcodeArea: 'B', expiresAt: new Date(Date.now()+86400000), startedAt: ['IN_PROGRESS','COMPLETED','RELEASED'].includes(status) ? new Date(Date.now()-120000) : null, completedAt: ['COMPLETED','RELEASED'].includes(status) ? new Date(Date.now()-60000) : null } });
    const p = await db.servicePayment.create({ data: { jobId: j.id, customerId: customer.id, contractorId: provider.id, grossPence: 10000, platformFeeRate: .09, platformFeePence: 900, contractorPence: 9100, status: status === 'ACCEPTED' ? 'PENDING' : status === 'RELEASED' ? 'RELEASED' : 'PAID', stripePaymentIntentId: `pi_${randomUUID()}`, stripeCheckoutSessionId: `cs_${randomUUID()}`, stripeTransferId: status === 'RELEASED' ? `tr_${randomUUID()}` : null } });
    return { j, p };
  }
  const current = (id: string) => db.serviceJob.findUniqueOrThrow({ where: { id }, include: { payment: true } });
  function gate() { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; }

  it('admin list returns vehicles, searches registrations and paginates matching jobs', async () => {
    const { j } = await job('OPEN');
    const registration = `QA${randomUUID().slice(0,8)}`;
    await db.serviceJobVehicle.create({ data: { jobId: j.id, registration, make: 'Test', model: 'Admin' } });
    const rows = await service.adminListJobs({ q: registration, page: 1, limit: 1 });
    expect(rows).toHaveLength(1); expect(rows[0].id).toBe(j.id);
    expect(rows[0].vehicles).toEqual(expect.arrayContaining([expect.objectContaining({ registration })]));
    expect(await service.adminListJobs({ q: registration, page: 2, limit: 1 })).toHaveLength(0);
    await expect(service.adminListJobs({ page: 0 })).rejects.toThrow('positive page');
  });
  it('a dispute blocks customer and automatic payout', async () => {
    const { j } = await job(); await service.openDispute(customer.id, j.id, 'Work incomplete');
    await expect(service.confirmCompletion(customer.id, j.id)).rejects.toThrow();
    await expect((service as any).release(j.id, 'automatic completion')).rejects.toThrow();
    expect(stripe.transfers.create).not.toHaveBeenCalled();
  });
  it('a stale release read cannot overtake a committed dispute', async () => {
    const { j } = await job(); const entered = gate(), resume = gate();
    const original = db.serviceJob.findUnique.bind(db.serviceJob);
    const spy = jest.spyOn(db.serviceJob as any, 'findUnique').mockImplementationOnce(async (args: any) => { const snapshot = await original(args); entered.resolve(); await resume.promise; return snapshot; });
    const release = (service as any).release(j.id, 'auto').then(() => null, (e: any) => e);
    await entered.promise; await service.openDispute(customer.id, j.id, 'Not done'); resume.resolve();
    expect(await release).toBeInstanceOf(Error); spy.mockRestore();
    expect((await current(j.id)).status).toBe('DISPUTED'); expect(stripe.transfers.create).not.toHaveBeenCalled();
  });
  it('a payout claim blocks a concurrent dispute and refund', async () => {
    const { j } = await job(); const entered = gate(), resume = gate();
    stripe.transfers.create.mockImplementation(async (args: any) => { entered.resolve(); await resume.promise; return { id: `tr_${randomUUID()}`, ...args }; });
    const release = service.confirmCompletion(customer.id, j.id); await entered.promise;
    await expect(service.openDispute(customer.id, j.id, 'Too late')).rejects.toThrow('Settlement');
    await expect(service.adminResolveDispute(customer.id, j.id, { outcome: 'REFUND' })).rejects.toThrow();
    resume.resolve(); await release; expect(stripe.transfers.create).toHaveBeenCalledTimes(1); expect(stripe.refunds.create).not.toHaveBeenCalled();
  });
  it('Stripe timeout retains the claim and blocks the opposite action', async () => {
    const { j, p } = await job('DISPUTED'); stripe.transfers.create.mockRejectedValue(new Error('response lost'));
    await expect(service.adminResolveDispute(customer.id, j.id, { outcome: 'RELEASE' })).rejects.toThrow('response lost');
    expect((await current(j.id)).payment?.stripeTransferId).toBe(`claim:release:${p.id}`);
    await expect(service.adminResolveDispute(customer.id, j.id, { outcome: 'REFUND' })).rejects.toThrow('unresolved');
    expect(stripe.refunds.create).not.toHaveBeenCalled();
  });
  it('does not blind-retry past Stripe idempotency retention', async () => {
    const { j, p } = await job(); await db.servicePayment.update({ where: { id: p.id }, data: { stripeTransferId: `claim:release:${p.id}`, settlementStartedAt: new Date(Date.now()-25*3600000) } });
    await expect(service.confirmCompletion(customer.id, j.id)).rejects.toThrow('retry window'); expect(stripe.transfers.create).not.toHaveBeenCalled();
  });
  it.each(['pending', 'failed', 'canceled'])('a %s refund never reports money returned', async status => {
    const { j, p } = await job('DISPUTED'); stripe.refunds.create.mockImplementation(async (args: any) => ({ id: `re_${randomUUID()}`, status, ...args }));
    await expect(service.adminResolveDispute(customer.id, j.id, { outcome: 'REFUND' })).rejects.toThrow('Funds remain locked');
    const after = await current(j.id); expect(after.status).toBe('DISPUTED'); expect(after.payment?.status).toBe('PAID'); expect(after.payment?.stripeTransferId).toBe(`claim:refund:${p.id}`);
    await expect(service.adminResolveDispute(customer.id, j.id, { outcome: 'RELEASE' })).rejects.toThrow(); expect(stripe.transfers.create).not.toHaveBeenCalled();
  });
  it('£20 refund on £100 settles £72.80 provider and £7.20 platform', async () => {
    const { j } = await job('DISPUTED'); await service.adminResolveDispute(customer.id, j.id, { outcome: 'PARTIAL_REFUND', refundAmountPence: 2000 });
    expect((await current(j.id)).payment).toMatchObject({ status: 'RELEASED', refundAmountPence: 2000, contractorPence: 7280, platformFeePence: 720 });
    expect(stripe.refunds.create.mock.calls[0][0].amount).toBe(2000); expect(stripe.transfers.create.mock.calls[0][0].amount).toBe(7280);
  });
  it('post-payout refund reverses provider funds first and never transfers again', async () => {
    const { j, p } = await job('RELEASED'); mockOriginalRefundTransfer(j, p, 10000, 'trr_synthetic'); await service.openDispute(customer.id, j.id, 'Reported later'); await service.adminResolveDispute(customer.id, j.id, { outcome: 'REFUND' });
    expect(stripe.transfers.createReversal.mock.calls[0][1].amount).toBe(9100); expect(stripe.refunds.create.mock.calls[0][0].amount).toBe(10000); expect(stripe.transfers.create).not.toHaveBeenCalled(); expect((await current(j.id)).status).toBe('CANCELLED');
  });
  function mockOriginalRefundTransfer(j: any, p: any, amount: number, reversalId: string) {
    const remainingProvider = Math.round((p.grossPence - amount) * 0.91);
    const metadata = { serviceJobId: j.id, servicePaymentId: p.id };
    const reversal = { id: reversalId, amount: p.contractorPence - remainingProvider, currency: 'gbp', transfer: p.stripeTransferId, metadata };
    const transfer = { id: p.stripeTransferId, amount: p.contractorPence, amount_reversed: reversal.amount, currency: 'gbp',
      destination: providerUser.stripeConnectAccountId, source_transaction: 'ch_synthetic', transfer_group: 'service-job-' + j.id,
      metadata, livemode: false, reversed: amount === p.grossPence, reversals: { data: [reversal], has_more: false } };
    stripe.transfers.retrieve.mockResolvedValue(transfer);
    stripe.paymentIntents.retrieve.mockResolvedValue({ id: p.stripePaymentIntentId, latest_charge: 'ch_synthetic',
      status: 'succeeded', currency: 'gbp', amount: p.grossPence, amount_received: p.grossPence, livemode: false, metadata });
  }

  async function finalizedPostTransferRefund(amount = 2000) {
    const { j, p } = await job('RELEASED');
    const reversalId = 'trr_' + randomUUID();
    mockOriginalRefundTransfer(j, p, amount, reversalId);
    stripe.transfers.createReversal.mockResolvedValueOnce({ id: reversalId });
    await service.openDispute(customer.id, j.id, 'Reported after provider transfer');
    await service.adminResolveDispute(customer.id, j.id, { outcome: amount === p.grossPence ? 'REFUND' : 'PARTIAL_REFUND', refundAmountPence: amount });
    const settled = await current(j.id), payment = settled.payment!;
    const metadata = { serviceJobId: j.id, servicePaymentId: p.id };
    const reversal = { id: payment.stripeReversalId!, amount: p.contractorPence - payment.contractorPence,
      currency: 'gbp', transfer: p.stripeTransferId, metadata };
    const transfer = { id: p.stripeTransferId!, amount: p.contractorPence, amount_reversed: reversal.amount,
      currency: 'gbp', destination: providerUser.stripeConnectAccountId, source_transaction: 'ch_synthetic',
      transfer_group: 'service-job-' + j.id, metadata, livemode: false, reversed: amount === p.grossPence,
      reversals: { data: [reversal], has_more: false } };
    const refund = { id: payment.stripeRefundId!, amount, status: 'succeeded', currency: 'gbp',
      payment_intent: p.stripePaymentIntentId, charge: 'ch_synthetic', metadata };
    const intent = { id: p.stripePaymentIntentId, latest_charge: 'ch_synthetic', currency: 'gbp',
      amount: p.grossPence, amount_received: p.grossPence, status: 'succeeded', livemode: false, metadata };
    stripe.transfers.retrieve.mockResolvedValue(transfer);
    stripe.refunds.retrieve.mockResolvedValue(refund);
    stripe.paymentIntents.retrieve.mockResolvedValue(intent);
    return { j, p, settled, transfer, refund, intent, event: { id: transfer.id, metadata } };
  }
  it.each([2000, 10000])('a canonical late failed refund requires review after finalized %ip refund', async amount => {
    const f = await finalizedPostTransferRefund(amount);
    const alert = jest.spyOn(service as any, 'notifyAdmins').mockResolvedValue(undefined);
    const failed = { ...f.refund, status: 'failed', failure_reason: 'declined', failure_balance_transaction: 'txn_returned' };
    stripe.refunds.retrieve.mockResolvedValue(failed);
    stripe.charges = { retrieve: jest.fn().mockResolvedValue({ id: 'ch_synthetic', payment_intent: f.intent.id,
      amount: f.p.grossPence, amount_captured: f.p.grossPence, currency: 'gbp', livemode: false, paid: true, status: 'succeeded',
      metadata: { serviceJobId: f.j.id, servicePaymentId: f.p.id } }) };
    await service.reconcileSettlementEvent('refund.failed', { id: failed.id, metadata: failed.metadata });
    const after = await current(f.j.id);
    expect(after.payment?.stripeRefundStatus).toBe('failed');
    expect(after.payment).toMatchObject({ status: f.settled.payment!.status, refundedAt: f.settled.payment!.refundedAt,
      grossPence: f.p.grossPence, refundAmountPence: amount, stripeRefundId: f.refund.id,
      contractorPence: f.settled.payment!.contractorPence, platformFeePence: f.settled.payment!.platformFeePence });
    expect(after.status).toBe(f.settled.status);
    expect(alert).toHaveBeenCalled();
    alert.mockRestore();
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
  });


  async function finalizedRefundFailure(amount = 2000, afterTransfer = true) {
    let f: any;
    if (afterTransfer) f = await finalizedPostTransferRefund(amount);
    else {
      const { j, p } = await job('DISPUTED');
      await service.adminResolveDispute(customer.id, j.id, { outcome: amount === p.grossPence ? 'REFUND' : 'PARTIAL_REFUND', refundAmountPence: amount });
      const settled = await current(j.id);
      const metadata = { serviceJobId: j.id, servicePaymentId: p.id };
      f = { j, p, settled, refund: { id: settled.payment!.stripeRefundId, amount, status: 'succeeded', currency: 'gbp',
        payment_intent: p.stripePaymentIntentId, charge: 'ch_synthetic', metadata },
        intent: { id: p.stripePaymentIntentId, latest_charge: 'ch_synthetic', currency: 'gbp', amount: p.grossPence,
          amount_received: p.grossPence, status: 'succeeded', livemode: false } };
    }
    f.refund.status = 'failed';
    f.charge = { id: 'ch_synthetic', payment_intent: f.intent.id, amount: f.p.grossPence, amount_captured: f.p.grossPence,
      currency: 'gbp', livemode: false, paid: true, status: 'succeeded' };
    // Normal checkout writes session metadata, not PaymentIntent/Charge metadata.
    delete f.intent.metadata;
    stripe.refunds.retrieve.mockResolvedValue(f.refund);
    stripe.paymentIntents.retrieve.mockResolvedValue(f.intent);
    stripe.charges = { retrieve: jest.fn().mockResolvedValue(f.charge) };
    f.failureEvent = { id: f.refund.id, metadata: { ...f.refund.metadata } };
    return f;
  }
  const failureNotes = (jobId: string) => db.$queryRawUnsafe<any[]>(
    'SELECT * FROM service_case_entries WHERE "entityId" = $1 AND "label" = $2', jobId, 'Refund failed — review required');

  it.each([2000, 10000])('late failed %ip refund before the original provider transfer preserves historical money', async amount => {
    const f = await finalizedRefundFailure(amount, false), before = await current(f.j.id);
    const creates = stripe.transfers.create.mock.calls.length;
    await service.reconcileSettlementEvent('refund.failed', f.failureEvent);
    const after = await current(f.j.id);
    expect(after).toEqual({ ...before, payment: { ...before.payment, stripeRefundStatus: 'failed', updatedAt: after.payment!.updatedAt } });
    expect(await failureNotes(f.j.id)).toHaveLength(1);
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripe.transfers.create).toHaveBeenCalledTimes(creates);
    expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
  });

  it.each([
    ['refund identity', (f: any) => { f.refund.id = 're_wrong'; }],
    ['refund payment', (f: any) => { f.refund.payment_intent = 'pi_wrong'; }],
    ['refund amount', (f: any) => { f.refund.amount++; }],
    ['refund currency', (f: any) => { f.refund.currency = 'usd'; }],
    ['refund status', (f: any) => { f.refund.status = 'pending'; }],
    ['refund job metadata', (f: any) => { f.refund.metadata.serviceJobId = 'wrong'; }],
    ['refund payment metadata', (f: any) => { f.refund.metadata.servicePaymentId = 'wrong'; }],
    ['refund charge', (f: any) => { f.refund.charge = 'ch_wrong'; }],
    ['missing refund charge', (f: any) => { delete f.refund.charge; }],
    ['intent identity', (f: any) => { f.intent.id = 'pi_wrong'; }],
    ['intent status', (f: any) => { f.intent.status = 'processing'; }],
    ['intent amount', (f: any) => { f.intent.amount++; }],
    ['intent received amount', (f: any) => { f.intent.amount_received--; }],
    ['intent currency', (f: any) => { f.intent.currency = 'usd'; }],
    ['intent charge', (f: any) => { f.intent.latest_charge = 'ch_wrong'; }],
    ['missing intent mode', (f: any) => { delete f.intent.livemode; }],
    ['charge identity', (f: any) => { f.charge.id = 'ch_wrong'; }],
    ['charge payment', (f: any) => { f.charge.payment_intent = 'pi_wrong'; }],
    ['charge amount', (f: any) => { f.charge.amount++; }],
    ['charge captured amount', (f: any) => { f.charge.amount_captured--; }],
    ['charge currency', (f: any) => { f.charge.currency = 'usd'; }],
    ['unpaid charge', (f: any) => { f.charge.paid = false; }],
    ['charge status', (f: any) => { f.charge.status = 'pending'; }],
    ['missing charge mode', (f: any) => { delete f.charge.livemode; }],
    ['different canonical modes', (f: any) => { f.charge.livemode = true; }],
    ['missing both canonical modes', (f: any) => { delete f.charge.livemode; delete f.intent.livemode; }],
  ])('late refund failure rejects mismatching %s without changing settlement', async (_name, mutate) => {
    const f = await finalizedRefundFailure();
    mutate(f);
    const before = await current(f.j.id);
    await service.reconcileSettlementEvent('refund.failed', f.failureEvent);
    expect(await current(f.j.id)).toEqual(before);
    expect(await failureNotes(f.j.id)).toHaveLength(0);
    expect(notify.create).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'SERVICE_REFUND_FAILED' }), expect.anything());
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
  });
  it('late refund failure rejects a test receipt bound to live canonical objects', async () => {
    const f = await finalizedRefundFailure();
    await db.servicePayment.update({ where: { id: f.p.id }, data: { stripeCheckoutSessionId: 'cs_test_' + randomUUID() } });
    f.intent.livemode = f.charge.livemode = true;
    const before = await current(f.j.id);
    await service.reconcileSettlementEvent('refund.failed', f.failureEvent);
    expect(await current(f.j.id)).toEqual(before);
    expect(await failureNotes(f.j.id)).toHaveLength(0);
  });

  it('concurrent failed-refund replays create one durable note and one notification per administrator', async () => {
    const f = await finalizedRefundFailure();
    const admin = await db.user.create({ data: { email: 'refund-review-' + randomUUID() + '@invalid.example', passwordHash: 'synthetic', role: 'ADMIN' } });
    const gateway = { sendNotification: jest.fn(), isUserConnected: () => true };
    const realNotifications = new NotificationsService(db, { get: () => gateway } as any, email as any);
    const reviewing = new ServicesService(db, realNotifications, email as any, payments as any, config as any);
    await Promise.all([reviewing.reconcileSettlementEvent('refund.failed', f.failureEvent), reviewing.reconcileSettlementEvent('refund.updated', f.failureEvent)]);
    const recorded = await current(f.j.id);
    await reviewing.reconcileSettlementEvent('refund.failed', f.failureEvent);
    expect(await current(f.j.id)).toEqual(recorded);
    expect(await failureNotes(f.j.id)).toHaveLength(1);
    const notices = await db.notification.findMany({ where: { userId: admin.id, entityId: f.j.id, type: 'SERVICE_REFUND_FAILED' } });
    expect(notices).toHaveLength(1);
    expect((notices[0].data as any).link).toBe('/dashboard/admin/services/jobs/' + f.j.id);
    expect(gateway.sendNotification.mock.calls.filter((x: any[]) => x[0] === admin.id)).toHaveLength(1);
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
  });

  it('a failed notification write is retried after the financial review commits without duplicates', async () => {
    const f = await finalizedRefundFailure();
    await db.user.create({ data: { email: 'refund-retry-' + randomUUID() + '@invalid.example', passwordHash: 'synthetic', role: 'ADMIN' } });
    const gateway = { sendNotification: jest.fn(), isUserConnected: () => true };
    const realNotifications = new NotificationsService(db, { get: () => gateway } as any, email as any);
    const reviewing = new ServicesService(db, realNotifications, email as any, payments as any, config as any);
    const spy = jest.spyOn(realNotifications, 'create').mockRejectedValueOnce(new Error('synthetic notification database failure'));
    try {
      await expect(reviewing.reconcileSettlementEvent('refund.failed', f.failureEvent)).rejects.toThrow('synthetic notification database failure');
      const recorded = await current(f.j.id);
      expect(recorded.payment!.stripeRefundStatus).toBe('failed');
      expect(await failureNotes(f.j.id)).toHaveLength(1);
      await reviewing.reconcileSettlementEvent('refund.failed', f.failureEvent);
      const first = await db.notification.count({ where: { entityId: f.j.id, type: 'SERVICE_REFUND_FAILED' } });
      expect(first).toBeGreaterThan(0);
      await reviewing.reconcileSettlementEvent('refund.failed', f.failureEvent);
      expect(await db.notification.count({ where: { entityId: f.j.id, type: 'SERVICE_REFUND_FAILED' } })).toBe(first);
      expect(await current(f.j.id)).toEqual(recorded);
      expect(await failureNotes(f.j.id)).toHaveLength(1);
    } finally { spy.mockRestore(); }
  });

  it.each(['DISPUTED', 'CANCELLED', 'EXPIRED'] as const)('late failed refund preserves independent %s history and blocks every automatic resolution', async status => {
    const f = await finalizedRefundFailure();
    await db.serviceJob.update({ where: { id: f.j.id }, data: { status, cancelReason: 'Independent customer explanation' } });
    await db.servicePayment.update({ where: { id: f.p.id }, data: { externalDisputeId: 'dp_independent', externalDisputeStatus: 'needs_response' } });
    const before = await current(f.j.id);
    await service.reconcileSettlementEvent('refund.failed', f.failureEvent);
    const after = await current(f.j.id);
    expect(after).toEqual({ ...before, payment: { ...before.payment, stripeRefundStatus: 'failed', updatedAt: after.payment!.updatedAt } });
    for (const outcome of ['REFUND', 'PARTIAL_REFUND', 'RELEASE'] as const)
      await expect(service.adminResolveDispute(customer.id, f.j.id, { outcome, refundAmountPence: 2000 })).rejects.toThrow('manual Stripe reconciliation');
    await (service as any).reconcileHeldSettlement(f.p.id);
    expect(await current(f.j.id)).toEqual(after);
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
  });

  it('late refund lookup failure leaves financial status and case history unchanged', async () => {
    const f = await finalizedRefundFailure();
    stripe.charges.retrieve.mockRejectedValueOnce(new Error('synthetic canonical timeout'));
    await expect(service.reconcileSettlementEvent('refund.failed', f.failureEvent)).rejects.toThrow('synthetic canonical timeout');
    expect(await current(f.j.id)).toEqual(f.settled);
    expect(await failureNotes(f.j.id)).toHaveLength(0);
  });

  it('an exact reversal replay after failed refund keeps review silent, while additional reversal still escalates', async () => {
    const f = await finalizedRefundFailure();
    await service.reconcileSettlementEvent('refund.failed', f.failureEvent);
    const recorded = await current(f.j.id), alert = jest.spyOn(service as any, 'notifyAdmins').mockResolvedValue(undefined);
    try {
      await service.reconcileSettlementEvent('transfer.reversed', f.event);
      expect(await current(f.j.id)).toEqual(recorded);
      expect(alert).not.toHaveBeenCalled();
      f.transfer.amount_reversed++;
      f.transfer.reversals.data.push({ ...f.transfer.reversals.data[0], id: 'trr_extra', amount: 1 });
      await service.reconcileSettlementEvent('transfer.reversed', f.event);
      expect((await current(f.j.id)).status).toBe('DISPUTED');
      expect((await current(f.j.id)).payment).toEqual(recorded.payment);
      expect(alert).toHaveBeenCalledTimes(1);
      expect(await failureNotes(f.j.id)).toHaveLength(1);
    } finally { alert.mockRestore(); }
  });

  it('later canonical success cannot erase a recorded refund failure or authorize another payment action', async () => {
    const f = await finalizedRefundFailure();
    await service.reconcileSettlementEvent('refund.failed', f.failureEvent);
    const recorded = await current(f.j.id);
    f.refund.status = 'succeeded';
    await service.reconcileSettlementEvent('refund.updated', f.failureEvent);
    expect(await current(f.j.id)).toEqual(recorded);
    expect(await failureNotes(f.j.id)).toHaveLength(1);
    await expect(service.adminResolveDispute(customer.id, f.j.id, { outcome: 'REFUND' })).rejects.toThrow('manual Stripe reconciliation');
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
  });


  it('a stale admin release cannot close an independent bank dispute committed during Stripe lookup', async () => {
    const f = await finalizedPostTransferRefund(), entered = gate(), resume = gate();
    await db.serviceJob.update({ where: { id: f.j.id }, data: { status: 'DISPUTED', cancelReason: 'Customer case history' } });
    stripe.transfers.retrieve.mockImplementationOnce(async () => { entered.resolve(); await resume.promise; return f.transfer; });
    const release = service.adminResolveDispute(customer.id, f.j.id, { outcome: 'RELEASE' }).then(() => null, e => e);
    await entered.promise;
    stripe.disputes.retrieve.mockResolvedValue({ id: 'dp_' + randomUUID(), payment_intent: f.p.stripePaymentIntentId, status: 'needs_response' });
    const dispute = await stripe.disputes.retrieve();
    await service.reconcileSettlementEvent('charge.dispute.created', { id: dispute.id });
    const recorded = await current(f.j.id);
    resume.resolve();
    expect(await release).toEqual(expect.objectContaining({ message: expect.stringContaining('bank dispute') }));
    expect(await current(f.j.id)).toEqual(recorded);
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
  });

  it('a stale admin release cannot close a case after canonical refund failure commits', async () => {
    const f = await finalizedRefundFailure(), entered = gate(), resume = gate();
    await db.serviceJob.update({ where: { id: f.j.id }, data: { status: 'DISPUTED' } });
    stripe.transfers.retrieve.mockImplementationOnce(async () => { entered.resolve(); await resume.promise; return f.transfer; });
    const release = service.adminResolveDispute(customer.id, f.j.id, { outcome: 'RELEASE' }).then(() => null, e => e);
    await entered.promise;
    await service.reconcileSettlementEvent('refund.failed', f.failureEvent);
    const recorded = await current(f.j.id);
    resume.resolve();
    expect(await release).toEqual(expect.objectContaining({ message: expect.stringContaining('manual Stripe reconciliation') }));
    expect(await current(f.j.id)).toEqual(recorded);
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
  });

  it('an active refund event rereads finalization that wins during canonical lookup', async () => {
    const f = await finalizedRefundFailure(), entered = gate(), resume = gate();
    await restoreRefundClaim(f);
    stripe.refunds.retrieve.mockImplementationOnce(async () => { entered.resolve(); await resume.promise; return f.refund; });
    const event = service.reconcileSettlementEvent('refund.failed', f.failureEvent);
    await entered.promise;
    const final = f.settled.payment!;
    await db.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT id FROM service_jobs WHERE id = $1 FOR UPDATE', f.j.id);
      await tx.servicePayment.update({ where: { id: f.p.id }, data: {
        status: final.status, stripeTransferId: final.stripeTransferId, originalTransferId: final.originalTransferId,
        contractorPence: final.contractorPence, platformFeePence: final.platformFeePence, refundedAt: final.refundedAt,
        stripeReversalId: final.stripeReversalId, stripeRefundId: final.stripeRefundId, stripeRefundStatus: 'succeeded',
      } });
      await tx.serviceJob.update({ where: { id: f.j.id }, data: { status: f.settled.status } });
    });
    resume.resolve(); await event;
    expect((await current(f.j.id)).payment).toMatchObject({ stripeRefundStatus: 'failed', stripeRefundId: final.stripeRefundId, refundedAt: final.refundedAt });
    expect(await failureNotes(f.j.id)).toHaveLength(1);
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
  });


  it.each(['succeeded', 'pending', 'requires_action', 'canceled'])('sticky refund review retries a missing alert after canonical status becomes %s', async status => {
    const f = await finalizedRefundFailure();
    await db.user.create({ data: { email: 'refund-later-' + randomUUID() + '@invalid.example', passwordHash: 'synthetic', role: 'ADMIN' } });
    const gateway = { sendNotification: jest.fn(), isUserConnected: () => true };
    const realNotifications = new NotificationsService(db, { get: () => gateway } as any, email as any);
    const reviewing = new ServicesService(db, realNotifications, email as any, payments as any, config as any);
    const spy = jest.spyOn(realNotifications, 'create').mockRejectedValueOnce(new Error('synthetic missing durable notification'));
    try {
      await expect(reviewing.reconcileSettlementEvent('refund.failed', f.failureEvent)).rejects.toThrow('missing durable notification');
      const recorded = await current(f.j.id);
      f.refund.status = status;
      await reviewing.reconcileSettlementEvent('refund.updated', f.failureEvent);
      const count = await db.notification.count({ where: { entityId: f.j.id, type: 'SERVICE_REFUND_FAILED' } });
      expect(count).toBeGreaterThan(0);
      await reviewing.reconcileSettlementEvent('refund.updated', f.failureEvent);
      expect(await db.notification.count({ where: { entityId: f.j.id, type: 'SERVICE_REFUND_FAILED' } })).toBe(count);
      expect(await current(f.j.id)).toEqual(recorded);
      expect(await failureNotes(f.j.id)).toHaveLength(1);
    } finally { spy.mockRestore(); }
  });

  it('a sticky failed flag without its durable case proof cannot fabricate an alert from canonical success', async () => {
    const f = await finalizedRefundFailure();
    await db.servicePayment.update({ where: { id: f.p.id }, data: { stripeRefundStatus: 'failed' } });
    f.refund.status = 'succeeded';
    const before = await current(f.j.id), alert = jest.spyOn(service as any, 'notifyAdmins').mockResolvedValue(undefined);
    try {
      await service.reconcileSettlementEvent('refund.updated', f.failureEvent);
      expect(await current(f.j.id)).toEqual(before);
      expect(await failureNotes(f.j.id)).toHaveLength(0);
      expect(alert).not.toHaveBeenCalled();
    } finally { alert.mockRestore(); }
  });

  it.each([
    ['REFUND', true], ['PARTIAL_REFUND', true], ['RELEASE', true],
    ['REFUND', false], ['PARTIAL_REFUND', false], ['RELEASE', false],
  ] as const)('admin wrapper cannot return stale %s success while prior operation exists=%s', async (outcome, prior) => {
    const f = await finalizedRefundFailure(outcome === 'REFUND' ? 10000 : 2000);
    const operations = new ServiceOperationsService(db, service, notify as any);
    if (prior) await db.$executeRawUnsafe('INSERT INTO service_settlement_operations ("jobId","paymentId","adminId",outcome,status,"attemptCount","updatedAt") VALUES ($1,$2,$3,$4,$5,1,CURRENT_TIMESTAMP)',
      f.j.id, f.p.id, customer.id, outcome, 'SUCCEEDED');
    const entered = gate(), resume = gate(), original = db.$queryRaw.bind(db);
    const spy = jest.spyOn(db as any, '$queryRaw').mockImplementation(async (...args: any[]) => {
      const result = await (original as any)(...args);
      if (String(args[0]?.sql || '').includes('FROM "service_settlement_operations"')) { entered.resolve(); await resume.promise; }
      return result;
    });
    const resolving = operations.adminResolveDispute(customer.id, f.j.id, { outcome, refundAmountPence: 2000 }).then(() => null, e => e);
    await entered.promise;
    await service.reconcileSettlementEvent('refund.failed', f.failureEvent);
    const recorded = await current(f.j.id);
    resume.resolve();
    try {
      expect(await resolving).toEqual(expect.objectContaining({ message: expect.stringContaining('manual Stripe reconciliation') }));
      expect(await current(f.j.id)).toEqual(recorded);
      const entries = await db.$queryRawUnsafe<any[]>('SELECT id FROM service_case_entries WHERE "entityId"=$1 AND kind=$2', f.j.id, 'RESOLUTION');
      expect(entries).toHaveLength(0);
      const rows = await db.$queryRawUnsafe<any[]>('SELECT status FROM service_settlement_operations WHERE "jobId"=$1', f.j.id);
      expect(rows[0].status).toBe(prior ? 'SUCCEEDED' : 'REQUIRES_RECONCILIATION');
      expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    } finally { resume.resolve(); spy.mockRestore(); }
  });

  it('admin wrapper cannot mark fresh core success complete after a late failed refund commits', async () => {
    const f = await finalizedRefundFailure();
    await db.serviceJob.update({ where: { id: f.j.id }, data: { status: 'DISPUTED' } });
    const resolvingCore = { adminResolveDispute: async (adminId: string, jobId: string, input: any) => {
      const result = await service.adminResolveDispute(adminId, jobId, input);
      await service.reconcileSettlementEvent('refund.failed', f.failureEvent);
      return result;
    } };
    const operations = new ServiceOperationsService(db, resolvingCore as any, notify as any);
    await expect(operations.adminResolveDispute(customer.id, f.j.id, { outcome: 'RELEASE' })).rejects.toThrow('manual Stripe reconciliation');
    expect((await current(f.j.id)).payment!.stripeRefundStatus).toBe('failed');
    const rows = await db.$queryRawUnsafe<any[]>('SELECT status FROM service_settlement_operations WHERE "jobId"=$1', f.j.id);
    expect(rows[0].status).toBe('REQUIRES_RECONCILIATION');
    expect(await db.$queryRawUnsafe<any[]>('SELECT id FROM service_case_entries WHERE "entityId"=$1 AND kind=$2', f.j.id, 'RESOLUTION')).toHaveLength(0);
  });

  it('resolution mirror SQL failure rolls back to its savepoint without aborting the completed operation', async () => {
    const f = await finalizedRefundFailure();
    f.refund.status = 'succeeded';
    const operations = new ServiceOperationsService(db, service, notify as any);
    const mirror = jest.spyOn(operations as any, 'ensureResolutionCaseEntry').mockImplementationOnce(async (...args: any[]) => {
      await args[4].$queryRawUnsafe('SELECT * FROM synthetic_missing_resolution_table');
    });
    const result = await operations.adminResolveDispute(customer.id, f.j.id, { outcome: 'PARTIAL_REFUND', refundAmountPence: 2000 });
    expect(result.success).toBe(true);
    mirror.mockRestore();
    await operations.adminResolveDispute(customer.id, f.j.id, { outcome: 'PARTIAL_REFUND', refundAmountPence: 2000 });
    expect(await db.$queryRawUnsafe<any[]>('SELECT id FROM service_case_entries WHERE "entityId"=$1 AND kind=$2', f.j.id, 'RESOLUTION')).toHaveLength(1);
    expect(await current(f.j.id)).toEqual(f.settled);
  });

  it.each([2000, 10000])('a late canonical provider reversal leaves the finalized %ip refund unchanged', async amount => {
    const f = await finalizedPostTransferRefund(amount);
    const alert = jest.spyOn(service as any, 'notifyAdmins').mockResolvedValue(undefined);
    try {
      await service.reconcileSettlementEvent('transfer.reversed', f.event);
      await service.reconcileSettlementEvent('transfer.reversed', f.event);
      expect(await current(f.j.id)).toEqual(f.settled);
      expect(alert).not.toHaveBeenCalled();
      expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
      expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
      expect(stripe.transfers.create).not.toHaveBeenCalled();
    } finally { alert.mockRestore(); }
  });


  it.each([
    ['additional reversal', (f: any) => { f.transfer.amount_reversed += 1; f.transfer.reversals.data.push({ ...f.transfer.reversals.data[0], id: 'trr_other', amount: 1 }); }],
    ['truncated reversals', (f: any) => { f.transfer.reversals.has_more = true; }],
    ['different reversal ID', (f: any) => { f.transfer.reversals.data[0].id = 'trr_unknown'; }],
    ['reversal amount', (f: any) => { f.transfer.reversals.data[0].amount += 1; }],
    ['reversal currency', (f: any) => { f.transfer.reversals.data[0].currency = 'usd'; }],
    ['reversal ownership', (f: any) => { f.transfer.reversals.data[0].metadata = { servicePaymentId: 'another', serviceJobId: f.j.id }; }],
    ['reversal transfer', (f: any) => { f.transfer.reversals.data[0].transfer = 'tr_another'; }],
    ['transfer source charge', (f: any) => { f.transfer.source_transaction = 'ch_another'; }],
    ['transfer destination', (f: any) => { f.transfer.destination = 'acct_another'; }],
    ['transfer original amount', (f: any) => { f.transfer.amount += 1; }],
    ['transfer currency', (f: any) => { f.transfer.currency = 'usd'; }],
    ['transfer group', (f: any) => { f.transfer.transfer_group = 'service-job-another'; }],
    ['refund ID', (f: any) => { f.refund.id = 're_another'; }],
    ['refund amount', (f: any) => { f.refund.amount += 1; }],
    ['refund status', (f: any) => { f.refund.status = 'failed'; }],
    ['refund currency', (f: any) => { f.refund.currency = 'usd'; }],
    ['refund charge', (f: any) => { f.refund.charge = 'ch_another'; }],
    ['refund payment', (f: any) => { f.refund.payment_intent = 'pi_another'; }],
    ['refund ownership', (f: any) => { f.refund.metadata = { servicePaymentId: 'another', serviceJobId: f.j.id }; }],
    ['intent identity', (f: any) => { f.intent.id = 'pi_another'; }],
    ['intent amount received', (f: any) => { f.intent.amount_received -= 1; }],
    ['intent source charge', (f: any) => { f.intent.latest_charge = 'ch_another'; }],
    ['intent mode', (f: any) => { f.intent.livemode = true; }],
    ['missing canonical modes', (f: any) => { delete f.intent.livemode; delete f.transfer.livemode; }],
  ])('a finalized refund still requires review for a mismatching %s', async (_name, mutate) => {
    const f = await finalizedPostTransferRefund();
    mutate(f);
    const alert = jest.spyOn(service as any, 'notifyAdmins').mockResolvedValue(undefined);
    try {
      await service.reconcileSettlementEvent('transfer.reversed', f.event);
      const actual = await current(f.j.id);
      expect(actual.status).toBe('DISPUTED');
      expect(actual.payment).toEqual(f.settled.payment);
      expect(alert).toHaveBeenCalledTimes(1);
      expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
      expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
      expect(stripe.transfers.create).not.toHaveBeenCalled();
    } finally { alert.mockRestore(); }
  });

  async function restoreRefundClaim(f: any) {
    await db.serviceJob.update({ where: { id: f.j.id }, data: { status: 'DISPUTED' } });
    await db.servicePayment.update({ where: { id: f.p.id }, data: {
      status: 'RELEASED', stripeTransferId: 'claim:refund:' + f.p.id, originalTransferId: f.p.stripeTransferId,
      contractorPence: f.p.contractorPence, platformFeePence: f.p.platformFeePence,
      refundedAt: null, stripeReversalId: null, stripeRefundId: null, stripeRefundStatus: null,
      settlementStartedAt: new Date(),
    } });
  }

  it('recovers a lost successful reversal response without a second reversal', async () => {
    const f = await finalizedPostTransferRefund();
    await restoreRefundClaim(f);
    stripe.refunds.create.mockClear().mockResolvedValueOnce(f.refund);
    stripe.transfers.createReversal.mockClear();
    await service.reconcileSettlementEvent('transfer.reversed', f.event);
    const settled = await current(f.j.id);
    expect(settled.status).toBe('RELEASED');
    expect(settled.payment).toMatchObject({ stripeTransferId: f.p.stripeTransferId, stripeReversalId: f.transfer.reversals.data[0].id,
      stripeRefundId: f.refund.id, stripeRefundStatus: 'succeeded', contractorPence: 7280, platformFeePence: 720 });
    expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripe.transfers.create).not.toHaveBeenCalled();
  });

  it('re-reads finalized money after waiting for the job lock instead of using an earlier refund claim', async () => {
    const f = await finalizedPostTransferRefund();
    await restoreRefundClaim(f);
    let releaseWriter!: () => void, announceWriter!: (pid: number) => void;
    const hold = new Promise<void>(resolve => { releaseWriter = resolve; });
    const started = new Promise<number>(resolve => { announceWriter = resolve; });
    const writer = db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM service_jobs WHERE id = ${f.j.id} FOR UPDATE`;
      const [{ pid }] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
      const final = f.settled.payment!;
      await tx.servicePayment.update({ where: { id: f.p.id }, data: {
        status: final.status, stripeTransferId: final.stripeTransferId, originalTransferId: final.originalTransferId,
        contractorPence: final.contractorPence, platformFeePence: final.platformFeePence, refundedAt: final.refundedAt,
        stripeReversalId: final.stripeReversalId, stripeRefundId: final.stripeRefundId, stripeRefundStatus: final.stripeRefundStatus,
        settlementStartedAt: final.settlementStartedAt, updatedAt: final.updatedAt,
      } });
      await tx.serviceJob.update({ where: { id: f.j.id }, data: { status: f.settled.status, updatedAt: f.settled.updatedAt } });
      announceWriter(pid);
      await hold;
    }, { timeout: 10000 });
    const writerPid = await started;
    stripe.transfers.retrieve.mockClear();
    const replay = service.reconcileSettlementEvent('transfer.reversed', f.event);
    let observedLock = false;
    try {
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        const [{ waiting }] = await db.$queryRaw<Array<{ waiting: number }>>`SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE ${writerPid} = ANY(pg_blocking_pids(pid))`;
        if (waiting > 0) { observedLock = true; break; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(observedLock).toBe(true);
      expect(stripe.transfers.retrieve).not.toHaveBeenCalled();
    } finally { releaseWriter(); await writer; await replay; }
    expect(await current(f.j.id)).toEqual(f.settled);
    expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
  });


  it.each(['DISPUTED', 'CANCELLED', 'EXPIRED'] as const)('a known late refund reversal preserves independent %s history', async status => {
    const f = await finalizedPostTransferRefund();
    await db.serviceJob.update({ where: { id: f.j.id }, data: { status, cancelReason: 'Independent case history must remain' } });
    if (status === 'DISPUTED') await db.servicePayment.update({ where: { id: f.p.id },
      data: { externalDisputeId: 'dp_independent', externalDisputeStatus: 'needs_response' } });
    const before = await current(f.j.id), alert = jest.spyOn(service as any, 'notifyAdmins').mockResolvedValue(undefined);
    try {
      await service.reconcileSettlementEvent('transfer.reversed', f.event);
      expect(await current(f.j.id)).toEqual(before);
      expect(alert).not.toHaveBeenCalled();
    } finally { alert.mockRestore(); }
  });
  it('canonical Stripe lookup failure rolls back reversal reconciliation without changing money or history', async () => {
    const f = await finalizedPostTransferRefund();
    stripe.transfers.retrieve.mockRejectedValueOnce(new Error('Synthetic bounded canonical timeout'));
    const alert = jest.spyOn(service as any, 'notifyAdmins').mockResolvedValue(undefined);
    try {
      await expect(service.reconcileSettlementEvent('transfer.reversed', f.event)).rejects.toThrow('Synthetic bounded canonical timeout');
      expect(await current(f.j.id)).toEqual(f.settled);
      expect(alert).not.toHaveBeenCalled();
    } finally { alert.mockRestore(); }
  });
  it.each([false, true])('an additional provider reversal blocks held-refund reconciliation and admin retry (refund already recorded: %s)', async recorded => {
    const f = await finalizedPostTransferRefund();
    await restoreRefundClaim(f);
    await db.servicePayment.update({ where: { id: f.p.id }, data: { stripeReversalId: f.transfer.reversals.data[0].id,
      ...(recorded ? { stripeRefundId: f.refund.id, stripeRefundStatus: 'pending' } : {}) } });
    f.transfer.amount_reversed += 1;
    f.transfer.reversals.data.push({ ...f.transfer.reversals.data[0], id: 'trr_unknown_additional', amount: 1 });
    stripe.refunds.create.mockClear().mockResolvedValueOnce(f.refund);
    stripe.transfers.createReversal.mockClear();
    stripe.refunds.retrieve.mockClear();
    await service.reconcileSettlementEvent('transfer.reversed', f.event);
    const held = await current(f.j.id);
    await (service as any).reconcileHeldSettlement(f.p.id);
    expect(await current(f.j.id)).toEqual(held);
    await expect(service.adminResolveDispute(customer.id, f.j.id, { outcome: 'PARTIAL_REFUND', refundAmountPence: 2000 }))
      .rejects.toThrow('Provider transfer does not match');
    expect(await current(f.j.id)).toEqual(held);
    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
    expect(stripe.transfers.create).not.toHaveBeenCalled();
  });

  it('an additional reversal during the refund response keeps the claim held before finalization', async () => {
    const f = await finalizedPostTransferRefund();
    await restoreRefundClaim(f);
    await db.servicePayment.update({ where: { id: f.p.id }, data: { stripeReversalId: f.transfer.reversals.data[0].id } });
    stripe.transfers.createReversal.mockClear();
    stripe.refunds.create.mockClear().mockImplementationOnce(async () => {
      f.transfer.amount_reversed += 1;
      f.transfer.reversals.data.push({ ...f.transfer.reversals.data[0], id: 'trr_added_during_refund', amount: 1 });
      return f.refund;
    });
    const retry = () => service.adminResolveDispute(customer.id, f.j.id, { outcome: 'PARTIAL_REFUND', refundAmountPence: 2000 });
    await expect(retry()).rejects.toThrow('Provider transfer does not match');
    const held = await current(f.j.id);
    expect(held).toMatchObject({ status: 'DISPUTED', payment: { stripeTransferId: 'claim:refund:' + f.p.id,
      stripeRefundId: f.refund.id, stripeRefundStatus: 'succeeded', refundedAt: null, contractorPence: 9100, platformFeePence: 900 } });
    await expect(retry()).rejects.toThrow('Provider transfer does not match');
    expect(await current(f.j.id)).toEqual(held);
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
  });

  it('an unresolved refund amount cannot change', async () => {
    const { j } = await job('DISPUTED'); stripe.refunds.create.mockRejectedValue(new Error('lost'));
    await expect(service.adminResolveDispute(customer.id, j.id, { outcome: 'PARTIAL_REFUND', refundAmountPence: 2000 })).rejects.toThrow();
    await expect(service.adminResolveDispute(customer.id, j.id, { outcome: 'REFUND' })).rejects.toThrow('cannot change amount'); expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
  });
  it.each(['PAID','IN_PROGRESS','COMPLETED','RELEASED'])('provider can report inability to complete in %s', async status => {
    const { j } = await job(status); await service.requestJobChange(providerUser.id, provider.id, j.id, { kind: 'CANNOT_ATTEND', reason: 'Vehicle breakdown' });
    expect((await current(j.id)).status).toBe('DISPUTED'); expect(stripe.transfers.create).not.toHaveBeenCalled();
  });
  it.each(['COMPLETED', 'RELEASED'])('never reopens finished %s work through a reschedule', async status => {
    const { j } = await job(status);
    const before = await current(j.id);
    const proposed = new Date(Date.now() + 86_400_000).toISOString();
    await expect(service.requestJobChange(customer.id, null, j.id, {
      kind: 'RESCHEDULE', reason: 'Attempt to reset completed work', requestedFor: proposed,
    })).rejects.toThrow(/Only unfinished paid work can be rescheduled/);
    const after = await current(j.id);
    expect(after.status).toBe(before.status);
    expect(after.completedAt).toEqual(before.completedAt);
    expect(after.payment?.id).toBe(before.payment?.id);
  });

  it('only the other party can agree a reschedule; outsiders cannot act', async () => {
    const { j } = await job('PAID'); const when = new Date(Date.now()+86400000).toISOString();
    await expect(service.requestJobChange(outsider.id, null, j.id, { kind: 'CANCEL', reason: 'Forged' })).rejects.toThrow();
    await service.requestJobChange(customer.id, null, j.id, { kind: 'RESCHEDULE', reason: 'Need tomorrow', requestedFor: when });
    await expect(service.acceptReschedule(customer.id, null, j.id)).rejects.toThrow('other party'); await expect(service.acceptReschedule(outsider.id, null, j.id)).rejects.toThrow();
    await service.acceptReschedule(providerUser.id, provider.id, j.id); expect((await current(j.id)).status).toBe('PAID'); expect((await current(j.id)).requestedFor?.toISOString()).toBe(when);
  });
  it('complete but unpaid Checkout stays reserved', async () => {
    const { j, p } = await job('ACCEPTED'); await db.serviceJob.update({ where: { id: j.id }, data: { acceptedAt: new Date(Date.now()-2*3600000) } });
    stripe.checkout.sessions.retrieve.mockResolvedValue({ status: 'complete', payment_status: 'unpaid' }); await new ServicesLifecycleService(service, db, payments, notify as any).expireUnpaidAcceptedJobs();
    expect((await current(j.id)).status).toBe('ACCEPTED'); expect((await current(j.id)).payment?.id).toBe(p.id);
  });
  it('expired verification preserves assigned-work access but blocks new quotes', async () => {
    await db.contractorCapability.updateMany({ where: { contractorId: provider.id }, data: { status: 'PENDING', verificationStatus: 'REVERIFICATION_REQUIRED' } });
    expect((await new TradeTeamService(db, notify as any).tryResolveActor(providerUser.id))?.contractorProfileId).toBe(provider.id);
    const { j } = await job('OPEN'); await db.servicePayment.deleteMany({ where: { jobId: j.id } });
    await expect(service.upsertQuote(provider.id, ['DELIVERY'], providerUser.id, j.id, { amountPence: 10000 })).rejects.toThrow();
    await db.contractorCapability.updateMany({ where: { contractorId: provider.id }, data: { status: 'APPROVED', verificationStatus: 'VERIFIED' } });
  });
  it('quote price change during acceptance rolls back the reservation', async () => {
    const { j } = await job('OPEN'); await db.servicePayment.deleteMany({ where: { jobId: j.id } });
    const quote = await db.serviceQuote.create({ data: { jobId: j.id, contractorId: provider.id, submittedById: providerUser.id, amountPence: 10000 } });
    payments.refreshConnectAccountReadiness.mockImplementationOnce(async () => { await service.upsertQuote(provider.id, ['DELIVERY'], providerUser.id, j.id, { amountPence: 12000 }); return { ready: true, accountId: providerUser.stripeConnectAccountId }; });
    await expect(service.acceptQuote(customer.id, j.id, quote.id)).rejects.toThrow('quote changed'); expect((await current(j.id)).status).toBe('OPEN'); expect((await current(j.id)).payment).toBeNull();
  });
  it('inspection and delivery coexist for one auction; a duplicate inspection is rejected', async () => {
    const listing = await db.listing.create({ data: { sellerId: customer.id, title: 'Synthetic', price: 1000, slug: `trade-${randomUUID()}`, status: 'DRAFT', images: [], videoUrls: [] } });
    const auction = await db.auction.create({ data: { listingId: listing.id, startTime: new Date(), endTime: new Date(), reservePrice: 1000, startingBid: 100, minIncrement: 10 } });
    const data = { customerId: customer.id, title: 'Synthetic linked job', sourceAuctionId: auction.id, expiresAt: new Date(Date.now()+86400000) };
    await db.serviceJob.create({ data: { ...data, serviceType: 'DELIVERY' } }); await db.serviceJob.create({ data: { ...data, serviceType: 'INSPECTION' } });
    await expect(db.serviceJob.create({ data: { ...data, serviceType: 'INSPECTION' } })).rejects.toThrow();
  });
  it('a refund webhook finalizes pending funds once, with no second refund', async () => {
    const { j, p } = await job('DISPUTED'); const id = `re_${randomUUID()}`;
    stripe.refunds.create.mockImplementation(async (args: any) => ({ id, status: 'pending', ...args }));
    await expect(service.adminResolveDispute(customer.id, j.id, { outcome: 'REFUND' })).rejects.toThrow();
    stripe.refunds.retrieve.mockResolvedValue({ id, status: 'succeeded', amount: 10000, payment_intent: p.stripePaymentIntentId });
    const event = { id, metadata: { serviceJobId: j.id, servicePaymentId: p.id } };
    await service.reconcileSettlementEvent('refund.updated', event); await service.reconcileSettlementEvent('refund.updated', event);
    expect((await current(j.id)).payment?.status).toBe('REFUNDED'); expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
  });
  it('a late refund webhook cannot rewrite a finalized payment', async () => {
    const { j, p } = await job('DISPUTED'); const id = 're_' + randomUUID();
    stripe.refunds.create.mockRejectedValueOnce(new Error('lost response'));
    await expect(service.adminResolveDispute(customer.id, j.id, { outcome: 'REFUND' })).rejects.toThrow('lost response');
    const entered = gate(), proceed = gate();
    stripe.refunds.retrieve.mockImplementation(async () => { entered.resolve(); await proceed.promise; return { id, status: 'succeeded', amount: 10000, payment_intent: p.stripePaymentIntentId }; });
    const pending = service.reconcileSettlementEvent('refund.updated', { id, metadata: { serviceJobId: j.id, servicePaymentId: p.id } });
    await entered.promise;
    await service.adminResolveDispute(customer.id, j.id, { outcome: 'REFUND' });
    const settled = await current(j.id);
    proceed.resolve(); await pending;
    expect(await current(j.id)).toEqual(settled);
  });
  it('a late refund creation response cannot rewrite webhook-finalized payment', async () => {
    const { j, p } = await job('DISPUTED'); const id = 're_' + randomUUID();
    const entered = gate(), proceed = gate();
    stripe.refunds.create.mockImplementation(async (args: any) => { entered.resolve(); await proceed.promise; return { id, status: 'succeeded', ...args }; });
    const pending = service.adminResolveDispute(customer.id, j.id, { outcome: 'REFUND' });
    const rejected = expect(pending).rejects.toThrow();
    await entered.promise;
    stripe.refunds.retrieve.mockResolvedValue({ id, status: 'succeeded', amount: 10000, payment_intent: p.stripePaymentIntentId });
    await service.reconcileSettlementEvent('refund.updated', { id, metadata: { serviceJobId: j.id, servicePaymentId: p.id } });
    const settled = await current(j.id);
    proceed.resolve(); await rejected;
    expect(await current(j.id)).toEqual(settled);
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
  });
  it('canonical bank disputes freeze settlement and repeated notifications cannot release funds', async () => {
    const { j, p } = await job(); stripe.disputes.retrieve.mockResolvedValue({ id: 'dp_synthetic', payment_intent: p.stripePaymentIntentId, status: 'needs_response' });
    await service.reconcileSettlementEvent('charge.dispute.created', { id: 'dp_synthetic' });
    await service.reconcileSettlementEvent('charge.dispute.updated', { id: 'dp_synthetic' });
    await expect(service.adminResolveDispute(customer.id, j.id, { outcome: 'RELEASE' })).rejects.toThrow('bank dispute');
    expect((await current(j.id)).status).toBe('DISPUTED'); expect(stripe.transfers.create).not.toHaveBeenCalled();
  });
  it('an unrelated refund cannot finalize this payment', async () => {
    const { j, p } = await job('DISPUTED'); stripe.refunds.create.mockRejectedValue(new Error('timeout'));
    await expect(service.adminResolveDispute(customer.id, j.id, { outcome: 'REFUND' })).rejects.toThrow();
    stripe.refunds.retrieve.mockResolvedValue({ id: 're_wrong', status: 'succeeded', amount: 10000, payment_intent: 'pi_other' });
    await service.reconcileSettlementEvent('refund.updated', { id: 're_wrong', metadata: { serviceJobId: j.id, servicePaymentId: p.id } });
    expect((await current(j.id)).payment?.status).toBe('PAID'); expect((await current(j.id)).payment?.stripeRefundId).toBeNull();
  });
  it('withdrawal during acceptance cannot leave an accepted withdrawn quote', async () => {
    const { j } = await job('OPEN'); await db.servicePayment.deleteMany({ where: { jobId: j.id } });
    const quote = await db.serviceQuote.create({ data: { jobId: j.id, contractorId: provider.id, submittedById: providerUser.id, amountPence: 10000 } });
    payments.refreshConnectAccountReadiness.mockImplementationOnce(async () => { await service.withdrawQuote(provider.id, j.id); return { ready: true, accountId: providerUser.stripeConnectAccountId }; });
    await expect(service.acceptQuote(customer.id, j.id, quote.id)).rejects.toThrow('quote changed'); expect((await current(j.id)).status).toBe('OPEN'); expect((await current(j.id)).payment).toBeNull();
  });

});
