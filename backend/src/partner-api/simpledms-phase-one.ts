import { Prisma } from '@prisma/client';

export type PhaseOneState = {
  auctionId: string;
  runStart: Date;
  runId: string;
  observationId: string;
  currentBidGbp: Prisma.Decimal | number | null;
  currentBidUpdatedAt: Date | null;
  outcomeId: string;
  outcomeRevision: bigint;
  outcomeSignature: string;
  outcomeStatus: string;
  outcomeSourceUpdatedAt: Date | null;
  outcomeEvidenceBasis: string;
};

export type OutcomeEvidence = {
  status: string;
  wonAt: Date | null;
  startTime: Date;
  hasWinner: boolean;
  blocked: boolean;
  completionVerified: boolean;
  completedAt: Date | null;
};

export function sourceOutcome(e: OutcomeEvidence, now: Date) {
  const validTime = (d: Date | null) =>
    d instanceof Date &&
    Number.isFinite(d.getTime()) &&
    d >= e.startTime &&
    d <= now;
  const unknown = {
    status: 'UNKNOWN',
    sourceUpdatedAt: null as Date | null,
    evidenceBasis: 'NOT_SUPPLIED',
  };
  if (e.blocked) return unknown;
  // CANCELLED is an explicit source withdrawal, never inferred from absence.
  // updatedAt is not necessarily the withdrawal time, so do not mislabel it.
  if (e.status === 'CANCELLED')
    return {
      status: 'WITHDRAWN',
      sourceUpdatedAt: null,
      evidenceBasis: 'SOURCE_EXPLICIT_WITHDRAWAL',
    };
  if (e.status !== 'ENDED' || !e.hasWinner || !validTime(e.wonAt))
    return unknown;
  if (
    e.completionVerified &&
    validTime(e.completedAt) &&
    e.completedAt! >= e.wonAt!
  ) {
    return {
      status: 'SALE_CONFIRMED',
      sourceUpdatedAt: e.completedAt,
      evidenceBasis: 'SOURCE_CONFIRMED_COMPLETION',
    };
  }
  return {
    status: 'AWARDED',
    sourceUpdatedAt: e.wonAt,
    evidenceBasis: 'SOURCE_AWARD',
  };
}

export function bidObservation(state: PhaseOneState, observedAt: Date) {
  return {
    observationId: state.observationId,
    kind: 'OBSERVED_CURRENT_BID',
    observedAt: observedAt.toISOString(),
    currentBidUpdatedAt: state.currentBidUpdatedAt?.toISOString() ?? null,
  };
}
