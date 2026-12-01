-- Additive only. Apply with ON_ERROR_STOP before deploying the pilot.
BEGIN;
CREATE TABLE IF NOT EXISTS telephone_config (
 id TEXT PRIMARY KEY DEFAULT 'singleton', enabled BOOLEAN NOT NULL DEFAULT false,
 "maxDurationSeconds" INTEGER NOT NULL DEFAULT 180 CHECK ("maxDurationSeconds" BETWEEN 30 AND 300),
 "maxConcurrentCalls" INTEGER NOT NULL DEFAULT 1 CHECK ("maxConcurrentCalls" BETWEEN 1 AND 5),
 "dailyBudgetMicros" INTEGER NOT NULL DEFAULT 0 CHECK ("dailyBudgetMicros" >= 0),
 "monthlyBudgetMicros" INTEGER NOT NULL DEFAULT 0 CHECK ("monthlyBudgetMicros" >= 0),
 "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS telephone_calls (
 id TEXT PRIMARY KEY, "providerCallId" TEXT NOT NULL UNIQUE, "webhookId" TEXT NOT NULL UNIQUE,
 status TEXT NOT NULL DEFAULT 'ADMITTED', outcome TEXT NOT NULL DEFAULT 'IN_PROGRESS', summary TEXT NOT NULL DEFAULT '',
 "userId" TEXT, "pairingHash" TEXT UNIQUE, "pairingExpiresAt" TIMESTAMP(3), "verifiedUntil" TIMESTAMP(3),
 "transferRequestedAt" TIMESTAMP(3), "estimatedAiMicros" INTEGER NOT NULL DEFAULT 0,
 "reservedMicros" INTEGER NOT NULL, turns INTEGER NOT NULL DEFAULT 0,
 "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "deadlineAt" TIMESTAMP(3) NOT NULL, "endedAt" TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS telephone_calls_status_deadline_idx ON telephone_calls(status,"deadlineAt");
CREATE INDEX IF NOT EXISTS telephone_calls_started_idx ON telephone_calls("startedAt");
CREATE TABLE IF NOT EXISTS telephone_tickets (
 id TEXT PRIMARY KEY, "callId" TEXT NOT NULL REFERENCES telephone_calls(id) ON DELETE CASCADE,
 kind TEXT NOT NULL, category TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'OPEN',
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE("callId",kind)
);
CREATE TABLE IF NOT EXISTS telephone_budgets (day TEXT PRIMARY KEY, "reservedMicros" INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS telephone_audits (id TEXT PRIMARY KEY, "actorId" TEXT NOT NULL, action TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
ALTER TABLE telephone_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE telephone_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE telephone_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE telephone_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE telephone_audits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON telephone_config,telephone_calls,telephone_tickets,telephone_budgets,telephone_audits FROM anon, authenticated;
INSERT INTO telephone_config(id) VALUES ('singleton') ON CONFLICT DO NOTHING;
COMMIT;
