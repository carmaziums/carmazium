import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SimpleDmsService } from './simpledms.service';
import { bidObservation, sourceOutcome } from './simpledms-phase-one';

const start = new Date('2026-12-04T12:00:00Z');
const won = new Date('2026-12-04T14:00:00Z');
const now = new Date('2026-12-04T15:00:00Z');
const state: any = {
  auctionId: 'a',
  runStart: start,
  runId: 'run-a',
  observationId: 'obs-a',
  currentBidGbp: 2450,
  currentBidUpdatedAt: won,
  outcomeId: 'out-a',
  outcomeRevision: 1n,
};
const source = {
  status: 'ENDED',
  wonAt: won,
  startTime: start,
  hasWinner: true,
  blocked: false,
  completionVerified: false,
  completedAt: null,
};

describe('Phase One semantics', () => {
  it('does not turn a repeated read into a source change', () => {
    const a = bidObservation(state, won),
      b = bidObservation(state, now);
    expect(a.observationId).toBe(b.observationId);
    expect(a.currentBidUpdatedAt).toBe(b.currentBidUpdatedAt);
    expect(a.observedAt).not.toBe(b.observedAt);
  });
  it('preserves unknown source time without substituting observation time', () => {
    expect(
      bidObservation({ ...state, currentBidUpdatedAt: null }, now)
        .currentBidUpdatedAt,
    ).toBeNull();
  });
  it('does not equate an award with a completed sale', () => {
    expect(sourceOutcome(source, now)).toEqual({
      status: 'AWARDED',
      sourceUpdatedAt: won,
      evidenceBasis: 'SOURCE_AWARD',
    });
  });
  it('supports separately verified completion without a price', () => {
    const result = sourceOutcome(
      { ...source, completionVerified: true, completedAt: now },
      now,
    );
    expect(result.status).toBe('SALE_CONFIRMED');
    expect(Object.keys(result).sort()).toEqual([
      'evidenceBasis',
      'sourceUpdatedAt',
      'status',
    ]);
  });
  it.each([
    { hasWinner: false },
    { wonAt: null },
    { status: 'ACTIVE' },
    { status: 'SOLD' },
    { blocked: true },
    { wonAt: new Date('2027-01-01') },
    { wonAt: new Date('2026-01-01') },
  ])('fails closed for unsupported evidence %j', (delta) => {
    expect(sourceOutcome({ ...source, ...delta }, now).status).toBe('UNKNOWN');
  });
  it('does not infer UNSOLD from ENDED alone', () => {
    expect(sourceOutcome({ ...source, hasWinner: false }, now).status).toBe(
      'UNKNOWN',
    );
  });
  it('reports explicit withdrawal with unknown source time', () => {
    expect(sourceOutcome({ ...source, status: 'CANCELLED' }, now)).toEqual({
      status: 'WITHDRAWN',
      sourceUpdatedAt: null,
      evidenceBasis: 'SOURCE_EXPLICIT_WITHDRAWAL',
    });
  });
  it('rejects future or out-of-order completion timestamps', () => {
    for (const completedAt of [new Date('2027-01-01'), start]) {
      expect(
        sourceOutcome({ ...source, completionVerified: true, completedAt }, now)
          .status,
      ).toBe('AWARDED');
    }
  });
});

function harness(extra: Record<string, string> = {}) {
  const env = {
    PARTNER_API_SIMPLEDMS_PHASE_ONE_ENABLED: 'true',
    PARTNER_API_SIMPLEDMS_SHARE_CURRENT_BID: 'true',
    PARTNER_API_SIMPLEDMS_LISTING_IDS: '11111111-1111-4111-8111-111111111111',
    ...extra,
  };
  const db: any = {
    auction: {
      findFirst: jest.fn().mockResolvedValue({ id: 'a', startTime: start }),
    },
    $queryRaw: jest
      .fn()
      .mockResolvedValueOnce([state])
      .mockResolvedValueOnce([source])
      .mockResolvedValueOnce([state]),
  };
  const prisma: any = { ...db, $transaction: jest.fn((fn) => fn(db)) };
  return {
    db,
    prisma,
    service: new SimpleDmsService(prisma, { get: (k) => env[k] } as any),
  };
}
describe('Phase One outcome boundary', () => {
  it.each([
    'PARTNER_API_SIMPLEDMS_PHASE_ONE_ENABLED',
    'PARTNER_API_SIMPLEDMS_SHARE_CURRENT_BID',
  ])('is unavailable with %s disabled', async (flag) => {
    const { service, prisma } = harness({ [flag]: 'false' });
    await expect(service.outcome('a', 'run-a')).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('rechecks allowlist and permission and emits only the status allowlist', async () => {
    const { service, db, prisma } = harness();
    const result = await service.outcome('a', 'run-a');
    expect(prisma.$transaction.mock.calls[0][1]).toEqual({
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
    expect(db.auction.findFirst.mock.calls[0][0].where).toMatchObject({
      deletedAt: null,
      listingId: { in: ['11111111-1111-4111-8111-111111111111'] },
      listing: {
        is: {
          type: 'AUCTION',
          deletedAt: null,
          partnerDistributionAcceptedAt: { not: null },
        },
      },
    });
    expect(Object.keys(result).sort()).toEqual([
      'auctionOutcome',
      'auctionRunId',
      'observedAt',
      'version',
    ]);
    expect(Object.keys(result.auctionOutcome).sort()).toEqual([
      'evidenceBasis',
      'outcomeId',
      'revision',
      'sourceUpdatedAt',
      'status',
    ]);
  });
  it.each(['unobserved', 'different-run', 'relisted', 'permission-withdrawn'])(
    'denies %s',
    async (mode) => {
      const { service, db } = harness();
      db.$queryRaw.mockReset().mockResolvedValue(
        mode === 'unobserved'
          ? []
          : [
              {
                ...state,
                ...(mode === 'relisted'
                  ? { runStart: new Date('2026-12-05') }
                  : {}),
              },
            ],
      );
      if (mode === 'permission-withdrawn')
        db.auction.findFirst.mockResolvedValue(null);
      await expect(
        service.outcome('a', mode === 'different-run' ? 'other' : 'run-a'),
      ).rejects.toThrow(NotFoundException);
      expect(db.$queryRaw.mock.calls.length).toBeLessThanOrEqual(1);
    },
  );
});
