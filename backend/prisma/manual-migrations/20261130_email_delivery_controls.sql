-- Backend-only delivery controls. No account, verification or consent changes.
CREATE TABLE IF NOT EXISTS public.email_delivery_blocks (
  "recipientHash" text PRIMARY KEY CHECK ("recipientHash" ~ '^[a-f0-9]{64}$'),
  reason text NOT NULL CHECK (reason IN ('INVALID_RECIPIENT','TEMPORARY','SENDER_AUTH','UNKNOWN')),
  "blockedUntil" timestamptz,
  "sourceId" text NOT NULL,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.email_submission_receipts (
  "messageId" text NOT NULL,
  "recipientHash" text NOT NULL,
  provider text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("messageId", "recipientHash")
);
CREATE INDEX IF NOT EXISTS email_submission_receipts_created_idx ON public.email_submission_receipts("createdAt");
CREATE TABLE IF NOT EXISTS public.email_verification_limits (
  "recipientHash" text PRIMARY KEY,
  "lastAttemptAt" timestamptz NOT NULL DEFAULT now(),
  "windowStartedAt" timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS public.email_delivery_poll_state (
  id text PRIMARY KEY,
  "nextPollAt" timestamptz NOT NULL,
  "lastSuccessAt" timestamptz,
  "lastError" text
);
ALTER TABLE public.email_delivery_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_submission_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_verification_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_delivery_poll_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_delivery_blocks, public.email_submission_receipts, public.email_verification_limits, public.email_delivery_poll_state FROM anon, authenticated;
