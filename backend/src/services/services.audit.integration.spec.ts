import { ServiceOperationsService } from './service-operations.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ServiceJobAlertsService } from './service-job-alerts.service';
import { eligibleJobProviderWhere } from './service-job-alert-eligibility';
import { dealerServiceEligibilityWhere } from './dealer-service-eligibility';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { ServicesService } from './services.service';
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
    if (!process.env.DATABASE_URL?.includes('@127.0.0.1:5432/carmazium_damage_qa')) throw new Error('Disposable CI Postgres only.');
    db = new PrismaService();
    // The case journal is SQL-only and is absent from Prisma's disposable schema.
    for (const [file, start] of [
      ['20260913_trade_exchange_admin_operations.sql', 'CREATE TABLE IF NOT EXISTS public.service_case_entries'],
      ['20260919_tradexchange_private_documents.sql', 'alter table public.service_case_entries'],
      ['20260919_tradexchange_provider_verification.sql', 'alter table public.service_case_entries'],
    ]) {
      const sql = readFileSync(resolve(__dirname, '../../prisma/manual-migrations', file), 'utf8');
      const offset = sql.indexOf(start);
      if (offset < 0) throw new Error('Missing case journal DDL in ' + file);
      await db.$executeRawUnsafe(sql.slice(offset, sql.indexOf(';', offset) + 1));
    }
    const baseline = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20260919_tradexchange_admin_disputes_reviews_ops.sql'), 'utf8');
    await db.$executeRawUnsafe(baseline.slice(0, baseline.indexOf('create index')));
    const migration = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20261107_tradexchange_audit_settlement_and_job_changes.sql'), 'utf8');
    for (const statement of migration.split(';').filter(s => s.trim())) await db.$executeRawUnsafe(statement);
    const id = randomUUID();
    customer = await db.user.create({ data: { email: `trade-c-${id}@invalid.example`, passwordHash: 'synthetic', role: 'BUYER' } });
    providerUser = await db.user.create({ data: { email: `trade-p-${id}@invalid.example`, passwordHash: 'synthetic', role: 'DEALER', stripeConnectAccountId: 'acct_synthetic', stripeConnectOnboardingComplete: true } });
    const dealer = await db.dealerProfile.create({ data: { userId: providerUser.id, companyName: 'Synthetic service test', vatNumber: 'SYNTHETIC', isVerified: true } });
    const kyc = await db.dealerKyc.create({ data: {
        dealerProfileId: dealer.id, companyHouseName: 'Synthetic service test', representativeName: 'Synthetic owner', representativePosition: 'Owner',
        vatNumber: 'SYNTHETIC', companyRegistrationNumber: 'SYNTHETIC', personOfSignificantControl: 'Synthetic owner', directorName: 'Synthetic owner',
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
    payments = { getStripeClient: async () => stripe, refreshConnectAccountReadiness: jest.fn().mockResolvedValue({ ready: true, accountId: 'acct_synthetic' }) };
    service = new ServicesService(db, notify as any, email as any, payments as any, config as any);
  });
  it('persists provider acceptance across fresh connections without crossing accounts or capabilities', async () => {
    const delivery = await db.contractorCapability.findUniqueOrThrow({
      where: { contractorId_serviceType: { contractorId: provider.id, serviceType: 'DELIVERY' } },
    });
    const inspection = await db.contractorCapability.findUniqueOrThrow({
      where: { contractorId_serviceType: { contractorId: provider.id, serviceType: 'INSPECTION' } },
    });
    const ops = new ServiceOperationsService(db, service, notify as any);
    const input = { businessName: 'Synthetic Trade QA', businessAddress: 'Synthetic CI address', phone: '07700900123',
      registeredBusiness: true, accepted: true };
    await expect(ops.declareProviderBusiness(outsider.id, delivery.id, input)).rejects.toThrow();
    await expect(ops.declareProviderBusiness(providerUser.id, delivery.id, { ...input, accepted: false })).rejects.toThrow();
    const first = await ops.declareProviderBusiness(providerUser.id, delivery.id, input);
    expect(first.verification.declarationCurrent).toBe(true);
    const fresh = new PrismaService();
    try {
      const reloaded = new ServiceOperationsService(fresh, service, notify as any);
      const response = await reloaded.providerCapabilityVerification(providerUser.id, delivery.id);
      expect(response.verification.declarationCurrent).toBe(true);
      expect(response.verification.declaration).toEqual(first.verification.declaration);
      expect(response.verification.declaration).toMatchObject({
        businessName: input.businessName, acceptedBy: providerUser.id, acceptedAt: expect.any(String),
      });
      expect((await reloaded.providerCapabilityVerification(providerUser.id, inspection.id)).verification.declaration).toEqual(inspection.providerDeclaration);
      await expect(reloaded.providerCapabilityVerification(outsider.id, delivery.id)).rejects.toThrow();
    } finally {
      await fresh.$disconnect();
    }
  }, 30000);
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
    const secondUser = await db.user.create({data:{email:`trade-second-${randomUUID()}@invalid.example`,passwordHash:'synthetic',role:'CONTRACTOR',stripeConnectAccountId:'acct_synthetic_second',stripeConnectOnboardingComplete:true}});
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
    const { j } = await job('RELEASED'); await service.openDispute(customer.id, j.id, 'Reported later'); await service.adminResolveDispute(customer.id, j.id, { outcome: 'REFUND' });
    expect(stripe.transfers.createReversal.mock.calls[0][1].amount).toBe(9100); expect(stripe.refunds.create.mock.calls[0][0].amount).toBe(10000); expect(stripe.transfers.create).not.toHaveBeenCalled(); expect((await current(j.id)).status).toBe('CANCELLED');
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
    payments.refreshConnectAccountReadiness.mockImplementationOnce(async () => { await service.upsertQuote(provider.id, ['DELIVERY'], providerUser.id, j.id, { amountPence: 12000 }); return { ready: true, accountId: 'acct_synthetic' }; });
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
    payments.refreshConnectAccountReadiness.mockImplementationOnce(async () => { await service.withdrawQuote(provider.id, j.id); return { ready: true, accountId: 'acct_synthetic' }; });
    await expect(service.acceptQuote(customer.id, j.id, quote.id)).rejects.toThrow('quote changed'); expect((await current(j.id)).status).toBe('OPEN'); expect((await current(j.id)).payment).toBeNull();
  });

});
