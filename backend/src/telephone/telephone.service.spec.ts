import { createHmac } from 'node:crypto';
import { TelephoneService } from './telephone.service';
import { AI_RESERVATION_MICROS } from './telephone-policy';
const config = {
  enabled: true,
  maxDurationSeconds: 180,
  maxConcurrentCalls: 1,
  dailyBudgetMicros: 100000000,
  monthlyBudgetMicros: 500000000,
};
const call = {
  id: 'c1',
  providerCallId: 'rtc_1',
  status: 'ACTIVE',
  outcome: 'IN_PROGRESS',
  deadlineAt: new Date(Date.now() + 180000),
  userId: null,
  verifiedUntil: null,
};
const secret = 'whsec_' + Buffer.alloc(32, 42).toString('base64');
function delivery() {
  const raw = Buffer.from(
    JSON.stringify({
      type: 'realtime.call.incoming',
      data: { call_id: 'rtc_1' },
    }),
  );
  const ts = String(Math.floor(Date.now() / 1000));
  return {
    raw,
    headers: {
      'webhook-id': 'wh_1',
      'webhook-timestamp': ts,
      'webhook-signature':
        'v1,' +
        createHmac('sha256', Buffer.alloc(32, 42))
          .update(`wh_1.${ts}.`)
          .update(raw)
          .digest('base64'),
    },
  };
}
describe('telephone service safeguards', () => {
  let db: any, service: TelephoneService, provider: jest.SpyInstance;
  const originalEnv = { ...process.env };
  beforeEach(() => {
    Object.assign(process.env, {
      TELEPHONE_STORAGE_ENABLED: 'true',
      TELEPHONE_LIVE_ENABLED: 'true',
      TELEPHONE_OPENAI_API_KEY: 'test-not-a-real-key',
      TELEPHONE_WEBHOOK_SECRET: secret,
      TELEPHONE_GATEWAY_TESTED: 'true',
      TELEPHONE_COSTS_APPROVED: 'true',
      TELEPHONE_PRIVACY_REVIEWED: 'true',
      TELEPHONE_E2E_PASSED: 'true',
      TELEPHONE_PUBLIC_NUMBER: '+441210000001',
      TELEPHONE_HUMAN_NUMBER: '+441210000002',
      TELEPHONE_GATEWAY_MAX_CALL_MICROS: '1000000',
    });
    const fn = (v: any) => jest.fn().mockResolvedValue(v);
    db = {
      $queryRaw: fn([]),
      $executeRaw: fn(0),
      telephoneConfig: {
        findUnique: fn({ ...config }),
        upsert: fn(config),
        update: fn(config),
      },
      telephoneCall: {
        findUnique: fn({ ...call }),
        findFirst: fn(null),
        count: fn(0),
        create: fn({ ...call }),
        update: fn({ ...call, estimatedAiMicros: 0 }),
        updateMany: fn({ count: 1 }),
        findMany: fn([]),
        deleteMany: fn({ count: 0 }),
      },
      telephoneBudget: {
        findUnique: fn(null),
        aggregate: fn({ _sum: { reservedMicros: 0 } }),
        upsert: fn({}),
      },
      telephoneAudit: { create: fn({}), deleteMany: fn({ count: 0 }) },
      telephoneTicket: {
        upsert: fn({
          id: 't1',
          status: 'OPEN',
          category: 'TECHNICAL',
          kind: 'create_support_ticket',
        }),
      },
      user: {
        findUnique: fn({
          id: 'u1',
          role: 'BUYER',
          isEmailVerified: true,
          deletedAt: null,
          lockoutUntil: null,
        }),
      },
      listing: {
        findMany: fn([
          {
            id: 'l1',
            make: 'Honda',
            model: 'Civic',
            slug: 'honda-civic',
            price: '1000',
          },
        ]),
      },
    };
    db.$transaction = jest.fn((f: any) => f(db));
    service = new TelephoneService(db);
    provider = jest.spyOn(service, 'provider').mockResolvedValue(undefined);
    jest.spyOn(service as any, 'attach').mockImplementation(() => undefined);
  });
  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });
  it('runs safely without database tables when storage is off', async () => {
    delete process.env.TELEPHONE_STORAGE_ENABLED;
    expect((await service.dashboard()).config).toBeNull();
    await service.watchdog();
    expect(db.telephoneCall.findMany).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
  });
  it('blocks enabling before external activation checks pass', async () => {
    delete process.env.TELEPHONE_E2E_PASSED;
    await expect(service.configure('admin', config)).rejects.toThrow();
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it('rejects unsigned webhooks before any external access', async () => {
    await expect(service.incoming(Buffer.from('{}'), {})).rejects.toThrow();
    expect(provider).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });
  it('rejects calls when live flag is off', async () => {
    delete process.env.TELEPHONE_LIVE_ENABLED;
    const d = delivery();
    await service.incoming(d.raw, d.headers);
    expect(provider).toHaveBeenCalledWith('rtc_1', 'reject', {
      status_code: 503,
    });
  });
  it('reserves before accepting and attaches once', async () => {
    const d = delivery();
    await service.incoming(d.raw, d.headers);
    expect(db.telephoneBudget.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          reservedMicros: AI_RESERVATION_MICROS + 1000000,
        }),
      }),
    );
    expect(provider).toHaveBeenCalledWith(
      'rtc_1',
      'accept',
      expect.objectContaining({
        model: 'gpt-realtime-2.1-mini',
        max_output_tokens: 512,
      }),
    );
    expect(db.telephoneBudget.upsert.mock.invocationCallOrder[0]).toBeLessThan(
      provider.mock.invocationCallOrder[0],
    );
    expect((service as any).attach).toHaveBeenCalledTimes(1);
  });
  it('deduplicates calls across restarts and webhook delivery ids', async () => {
    db.telephoneCall.findFirst.mockResolvedValue(call);
    const d = delivery();
    expect(await service.incoming(d.raw, d.headers)).toEqual({
      duplicate: true,
    });
    expect(provider).not.toHaveBeenCalled();
  });
  it.each(['daily', 'monthly', 'concurrent'])(
    'enforces %s admission limit',
    async (mode) => {
      if (mode === 'daily')
        db.telephoneBudget.findUnique.mockResolvedValue({
          reservedMicros: config.dailyBudgetMicros,
        });
      if (mode === 'monthly')
        db.telephoneBudget.aggregate.mockResolvedValue({
          _sum: { reservedMicros: config.monthlyBudgetMicros },
        });
      if (mode === 'concurrent') db.telephoneCall.count.mockResolvedValue(1);
      const d = delivery();
      await service.incoming(d.raw, d.headers);
      expect(provider).toHaveBeenCalledWith('rtc_1', 'reject', {
        status_code: 486,
      });
      expect(db.telephoneBudget.upsert).not.toHaveBeenCalled();
    },
  );
  it('requires verification before dealer auction lookup', async () => {
    expect(
      await service.executeTool('c1', 'search_dealer_auctions', {
        query: 'Honda',
      }),
    ).toEqual({ error: 'WEBSITE_VERIFICATION_REQUIRED' });
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });
  it('never treats caller ID as verified identity', async () => {
    expect(await service.executeTool('c1', 'read_my_account', {})).toEqual({
      error: 'SIGN_IN_REQUIRED',
      checked: false,
    });
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });
  it('exposes only active public retail inventory', async () => {
    const result: any = await service.executeTool(
      'c1',
      'search_public_listings',
      { query: 'Honda' },
    );
    expect(db.listing.findMany.mock.calls[0][0].where).toMatchObject({
      type: 'CLASSIFIED',
      status: 'ACTIVE',
      deletedAt: null,
    });
    expect(result.listings[0].url).toBe(
      'https://carmazium.com/buy-cars/honda-civic',
    );
    expect(db.listing.findMany.mock.calls[0][0].select).not.toHaveProperty(
      'sellerId',
    );
  });
  it('rejects injected user identity before database access', async () => {
    expect(
      await service.executeTool('c1', 'read_my_account', { userId: 'victim' }),
    ).toEqual({ error: 'TOOL_NOT_ALLOWED_OR_INVALID_ARGUMENTS' });
    expect(db.telephoneCall.findUnique).not.toHaveBeenCalled();
  });
  it('rechecks account deletion for each private tool', async () => {
    db.telephoneCall.findUnique.mockResolvedValue({
      ...call,
      userId: 'u1',
      verifiedUntil: new Date(Date.now() + 10000),
    });
    db.user.findUnique.mockResolvedValue({
      deletedAt: new Date(),
      isEmailVerified: true,
    });
    expect(
      await service.executeTool('c1', 'read_my_account', {}),
    ).toMatchObject({ error: 'SIGN_IN_REQUIRED' });
  });
  it('stores only a hash of the short-lived pairing code', async () => {
    const result: any = await service.executeTool(
      'c1',
      'begin_verification',
      {},
    );
    expect(result.code).toMatch(/^[A-F0-9]{16}$/);
    expect(
      db.telephoneCall.update.mock.calls[0][0].data.pairingHash,
    ).not.toContain(result.code);
  });
  it('consumes pairing code atomically for the authenticated user', async () => {
    await service.pair('u1', '1234567890ABCDEF');
    expect(db.telephoneCall.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: null, status: 'ACTIVE' }),
        data: expect.objectContaining({ userId: 'u1', pairingHash: null }),
      }),
    );
  });
  it('rejects used or expired pairing codes', async () => {
    db.telephoneCall.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.pair('u1', '1234567890ABCDEF')).rejects.toThrow();
  });
  it('rejects unverified accounts', async () => {
    db.user.findUnique.mockResolvedValue({ isEmailVerified: false });
    await expect(service.pair('u1', '1234567890ABCDEF')).rejects.toThrow();
  });
  it('requires website verification for callbacks', async () => {
    expect(
      await service.executeTool('c1', 'request_callback', {
        category: 'OTHER',
        consent: true,
      }),
    ).toEqual({ error: 'WEBSITE_VERIFICATION_REQUIRED' });
    expect(db.telephoneTicket.upsert).not.toHaveBeenCalled();
  });
  it('deduplicates consented support tickets', async () => {
    const result: any = await service.executeTool(
      'c1',
      'create_support_ticket',
      { category: 'TECHNICAL', consent: true },
    );
    expect(result.ticketId).toBe('t1');
    expect(db.telephoneTicket.upsert.mock.calls[0][0].where).toEqual({
      callId_kind: { callId: 'c1', kind: 'create_support_ticket' },
    });
  });
  it('does not confuse accepted REFER with human answering', async () => {
    expect(await service.executeTool('c1', 'human_transfer', {})).toEqual({
      transferRequested: true,
      humanAnswered: false,
    });
    expect(provider).toHaveBeenCalledWith('rtc_1', 'refer', {
      target_uri: 'tel:+441210000002',
    });
  });
  it('prevents repeated transfer attempts', async () => {
    db.telephoneCall.updateMany.mockResolvedValue({ count: 0 });
    expect(await service.executeTool('c1', 'human_transfer', {})).toEqual({
      error: 'TRANSFER_ALREADY_REQUESTED',
    });
    expect(provider).not.toHaveBeenCalled();
  });
  it('prevents transfer loops back to public number', () => {
    process.env.TELEPHONE_HUMAN_NUMBER = process.env.TELEPHONE_PUBLIC_NUMBER;
    expect(service.readiness().ready).toBe(false);
  });
  it('disables admission before terminating active calls', async () => {
    db.telephoneCall.findMany.mockResolvedValue([{ id: 'c1' }]);
    await service.shutdown('admin');
    expect(db.telephoneConfig.update.mock.invocationCallOrder[0]).toBeLessThan(
      provider.mock.invocationCallOrder[0],
    );
    expect(provider).toHaveBeenCalledWith('rtc_1', 'hangup');
  });
  it('does not falsely mark failed hangup complete', async () => {
    provider.mockRejectedValue(new Error('offline'));
    await service.end('c1', 'LIMIT');
    expect(db.telephoneCall.updateMany).not.toHaveBeenCalled();
    expect(db.telephoneCall.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { outcome: 'HANGUP_RETRY_REQUIRED' },
    });
  });
  it('terminates local calls when database fails', async () => {
    const timer = setTimeout(() => {}, 10000);
    (service as any).connections.set('c1', {
      providerId: 'rtc_1',
      timer,
      socket: { close: jest.fn() },
      ending: false,
    });
    db.telephoneCall.findUnique.mockRejectedValue(new Error('offline'));
    db.telephoneCall.updateMany.mockRejectedValue(new Error('offline'));
    await expect(service.end('c1', 'STORAGE_FAILURE')).rejects.toThrow();
    expect(provider).toHaveBeenCalledWith('rtc_1', 'hangup');
    clearTimeout(timer);
  });
});
