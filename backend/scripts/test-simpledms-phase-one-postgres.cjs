/* Disposable local PostgreSQL only. Never accepts production/staging URLs. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
require('ts-node/register/transpile-only');
const { SimpleDmsService } = require('../src/partner-api/simpledms.service');
const url = new URL(process.env.SIMPLEDMS_TEST_DATABASE_URL || '');
if (
  url.hostname !== '127.0.0.1' ||
  url.port !== '55434' ||
  url.pathname !== '/simpledms_phase_one_test'
)
  throw Error('Disposable local database required');
const pool = new Pool({ connectionString: url.toString() });
let checks = 0;
function check(v, message) {
  assert.ok(v, message);
  checks++;
}
const ago = (ms) => new Date(Date.now() - ms);
async function state(id = 'a') {
  return (await pool.query('SELECT * FROM simpledms_track_live_run($1)', [id]))
    .rows[0];
}
(async () => {
  const tables = await pool.query(
    "SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public'",
  );
  if (tables.rows[0].n) throw Error('Test database must be empty');
  await pool.query(`
    DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF; IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF; END $$;
    CREATE TABLE users(id TEXT PRIMARY KEY, "deletedAt" TIMESTAMP);
    CREATE TABLE listings(id TEXT PRIMARY KEY,"sellerId" TEXT);
    CREATE TABLE auctions(id TEXT PRIMARY KEY,"listingId" TEXT UNIQUE,"startTime" TIMESTAMP NOT NULL,
      "endTime" TIMESTAMP NOT NULL,status TEXT DEFAULT 'ACTIVE',"winnerId" TEXT,"wonAt" TIMESTAMP,
      "buyerRefusedAt" TIMESTAMP,"sellerFundsConfirmedAt" TIMESTAMP,"handoverSubmittedAt" TIMESTAMP,
      "sellerBonusReleasedAt" TIMESTAMP,"sellerBonusReleased" BOOLEAN DEFAULT false,
      "handoverRejectedAt" TIMESTAMP,"handoverProofPath" TEXT,"buyerFeePaid" BOOLEAN DEFAULT false,
      "buyerFeeTransactionId" TEXT);
    CREATE TABLE bids(id TEXT PRIMARY KEY,"listingId" TEXT, amount NUMERIC(12,2),"createdAt" TIMESTAMP,
      "deletedAt" TIMESTAMP,"cancelledAt" TIMESTAMP,"archivedAt" TIMESTAMP);
    CREATE TABLE transactions(id TEXT PRIMARY KEY, "deletedAt" TIMESTAMP,status TEXT,type TEXT,
      "listingId" TEXT,"userId" TEXT,amount NUMERIC(12,2),description TEXT);
    CREATE TABLE sale_cancellation_requests(id TEXT,"auctionId" TEXT,status TEXT);
    INSERT INTO users VALUES ('seller',NULL),('buyer',NULL);
    INSERT INTO listings VALUES ('l','seller'),('l2','seller');
  `);
  await pool.query(
    fs.readFileSync(
      path.join(
        __dirname,
        '../prisma/migrations/20261204180000_simpledms_observation_state/migration.sql',
      ),
      'utf8',
    ),
  );
  await pool.query(
    'INSERT INTO auctions(id,"listingId","startTime","endTime") VALUES ($1,$2,$3,$4),($5,$6,$3,$4)',
    ['a', 'l', ago(3600000), new Date(Date.now() + 3600000), 'a2', 'l2'],
  );
  await pool.query(
    'INSERT INTO bids(id,"listingId",amount,"createdAt") VALUES ($1,$2,$3,$4)',
    ['untracked', 'l', 2300, ago(300000)],
  );
  check(
    (
      await pool.query(
        'SELECT count(*)::int n FROM simpledms_observation_states',
      )
    ).rows[0].n === 0,
    'Ordinary bids must not initialise partner state',
  );
  let initial = await state();
  check(
    Number(initial.currentBidGbp) === 2300 &&
      initial.currentBidUpdatedAt === null,
    'Initial observation has no invented source time',
  );
  let repeated = await state();
  check(
    initial.observationId === repeated.observationId &&
      initial.runId === repeated.runId,
    'Repeated state stable',
  );

  await pool.query(
    'INSERT INTO bids(id,"listingId",amount,"createdAt") VALUES ($1,$2,$3,$4)',
    ['higher', 'l', 2450, ago(100000)],
  );
  let high = await state();
  check(
    high.observationId !== initial.observationId &&
      Number(high.currentBidGbp) === 2450,
    'Higher bid changes ID',
  );
  check(
    high.currentBidUpdatedAt instanceof Date,
    'Source change time captured',
  );
  await pool.query(
    'UPDATE bids SET "cancelledAt"=CURRENT_TIMESTAMP WHERE id=$1',
    ['higher'],
  );
  let cancelled = await state();
  check(
    Number(cancelled.currentBidGbp) === 2300 &&
      cancelled.observationId !== initial.observationId,
    'Return to earlier amount must not reuse earlier ID',
  );
  check(
    cancelled.currentBidUpdatedAt >= high.currentBidUpdatedAt,
    'Cancellation time is later source transition',
  );
  await pool.query('UPDATE bids SET "cancelledAt"=NULL WHERE id=$1', [
    'higher',
  ]);
  let restored = await state();
  check(
    Number(restored.currentBidGbp) === 2450 &&
      restored.observationId !== high.observationId,
    'Restored bid gets a new ID',
  );
  await pool.query('DELETE FROM bids WHERE id=$1', ['higher']);
  let removed = await state();
  check(
    Number(removed.currentBidGbp) === 2300 &&
      removed.observationId !== cancelled.observationId,
    'Hard-delete transition retained',
  );
  await pool.query(
    'INSERT INTO bids(id,"listingId",amount,"createdAt") VALUES ($1,$2,$3,$4)',
    ['lower', 'l', 2000, ago(100000)],
  );
  check(
    (await state()).observationId === removed.observationId,
    'Non-highest bid does not invent a changed bid',
  );
  const rollbackClient = await pool.connect();
  await rollbackClient.query('BEGIN');
  await rollbackClient.query(
    'UPDATE bids SET "cancelledAt"=CURRENT_TIMESTAMP WHERE id=$1',
    ['untracked'],
  );
  await rollbackClient.query('ROLLBACK');
  rollbackClient.release();
  check(
    (await state()).observationId === removed.observationId,
    'Rolled-back mutation leaves no observation',
  );
  await pool.query(
    'UPDATE bids SET "archivedAt"=CURRENT_TIMESTAMP WHERE "listingId"=$1',
    ['l'],
  );
  let empty = await state();
  check(empty.currentBidGbp === null, 'All invalid bids produce null');
  await pool.query('UPDATE auctions SET "startTime"=$1 WHERE id=$2', [
    ago(60000),
    'a',
  ]);
  let relisted = await state();
  check(
    relisted.runId !== initial.runId &&
      relisted.currentBidGbp === null &&
      relisted.currentBidUpdatedAt === null,
    'Relisting separates run and does not inherit bids/time',
  );
  await Promise.all(
    [3000, 3100, 3200].map((amount, i) =>
      pool.query(
        'INSERT INTO bids(id,"listingId",amount,"createdAt") VALUES ($1,$2,$3,$4)',
        ['concurrent-' + i, 'l', amount, ago(1000)],
      ),
    ),
  );
  let concurrent = await state();
  check(
    Number(concurrent.currentBidGbp) === 3200,
    'Concurrent source writes reconcile to valid highest',
  );
  await pool.query('UPDATE auctions SET "listingId"=$1 WHERE id=$2',['l3','a']);
  const moved=await state();
  check(moved.runId!==concurrent.runId && moved.currentBidGbp===null,'Moving to a different listing separates run');
  concurrent=moved;
  const independent = await pool.connect();
  const reread = (
    await independent.query('SELECT * FROM simpledms_track_live_run($1)', ['a'])
  ).rows[0];
  independent.release();
  check(
    reread.observationId === concurrent.observationId,
    'Independent connection retains durable identity',
  );
  const client = await pool.connect();
  await client.query('SET ROLE anon');
  for (const q of [
    'SELECT * FROM simpledms_observation_states',
    "SELECT * FROM simpledms_track_live_run('a')",
  ]) {
    let denied = false;
    try {
      await client.query(q);
    } catch (e) {
      denied = e.code === '42501';
    }
    check(denied, 'Client cannot read state or invoke tracking');
  }
  await client.query('RESET ROLE');
  client.release();

  // Exercise the actual service SQL against PostgreSQL. Permission/allowlist
  // ORM filters are tested separately in Jest; this adapter handles fixtures only.
  const dbFor = (c) => ({
    auction: {
      findFirst: async ({ where }) =>
        (
          await c.query('SELECT id,"startTime" FROM auctions WHERE id=$1', [
            where.id,
          ])
        ).rows[0] || null,
    },
    $queryRaw: async (q) => (await c.query(q.text, q.values)).rows,
  });
  const prisma = {
    $transaction: async (fn) => {
      const c = await pool.connect();
      try {
        await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
        const result = await fn(dbFor(c));
        await c.query('COMMIT');
        return result;
      } catch (e) {
        await c.query('ROLLBACK');
        throw e;
      } finally {
        c.release();
      }
    },
  };
  const env = {
    PARTNER_API_SIMPLEDMS_PHASE_ONE_ENABLED: 'true',
    PARTNER_API_SIMPLEDMS_SHARE_CURRENT_BID: 'true',
  };
  const service = new SimpleDmsService(prisma, { get: (k) => env[k] });
  const run = (await state('a2')).runId;
  await pool.query(
    'UPDATE auctions SET status=$1,"winnerId"=$2,"wonAt"=$3 WHERE id=$4',
    ['ENDED', 'buyer', ago(50000), 'a2'],
  );
  const award = await service.outcome('a2', run);
  check(award.auctionOutcome.revision==='1','First observed outcome revision is one');
  check((await service.outcome('a2',run)).auctionOutcome.revision==='1','Repeated outcome does not advance revision');
  check(
    award.auctionOutcome.status === 'AWARDED',
    'Award is not a completed sale',
  );
  check(
    (await service.outcome('a2', run)).auctionOutcome.outcomeId ===
      award.auctionOutcome.outcomeId,
    'Repeated outcome ID stable',
  );
  await pool.query(
    `INSERT INTO transactions VALUES ('fee',NULL,'COMPLETED','COMMISSION','l2','buyer',125,NULL)`,
  );
  await pool.query(
    `UPDATE auctions SET "buyerFeePaid"=true,"buyerFeeTransactionId"='fee',
    "sellerFundsConfirmedAt"=$1,"handoverSubmittedAt"=$2,"sellerBonusReleased"=true,
    "sellerBonusReleasedAt"=$3,"handoverProofPath"='a2/private-proof' WHERE id='a2'`,
    [ago(40000), ago(30000), ago(20000)],
  );
  const sold = await service.outcome('a2', run);
  check(sold.auctionOutcome.revision==='2','Completion advances revision');
  check(BigInt(award.auctionOutcome.revision)<BigInt(sold.auctionOutcome.revision),'Delayed award is older than completion');
  check(
    sold.auctionOutcome.status === 'SALE_CONFIRMED' &&
      sold.auctionOutcome.outcomeId !== award.auctionOutcome.outcomeId,
    'Verified source completion has distinct outcome',
  );
  check(
    !/private-proof|seller|buyer|fee|price|vat|2450/i.test(
      JSON.stringify(sold),
    ),
    'No private data or Phase Two fields',
  );
  await pool.query("UPDATE transactions SET \"userId\"='seller' WHERE id='fee'");
  check((await service.outcome('a2',run)).auctionOutcome.status==='AWARDED','Mismatched fee cannot confirm completion');
  await pool.query("UPDATE transactions SET \"userId\"='buyer' WHERE id='fee'");
  await pool.query("UPDATE auctions SET \"handoverRejectedAt\"=CURRENT_TIMESTAMP WHERE id='a2'");
  check((await service.outcome('a2',run)).auctionOutcome.status==='AWARDED','Rejected proof cannot confirm completion');
  await pool.query("UPDATE auctions SET \"handoverRejectedAt\"=NULL WHERE id='a2'");
  await pool.query(
    "INSERT INTO sale_cancellation_requests VALUES ('cancel','a2','PENDING_ADMIN')",
  );
  check(
    (await service.outcome('a2', run)).auctionOutcome.status === 'UNKNOWN',
    'Pending cancellation suppresses completed outcome',
  );
  await pool.query('DELETE FROM sale_cancellation_requests');
  await pool.query(
    'UPDATE auctions SET "sellerFundsConfirmedAt"=NULL WHERE id=\'a2\'',
  );
  check(
    (await service.outcome('a2', run)).auctionOutcome.status === 'AWARDED',
    'Legacy proof without actual funds attestation is not confirmed',
  );
  await pool.query("UPDATE auctions SET status='CANCELLED' WHERE id='a2'");
  check(
    (await service.outcome('a2', run)).auctionOutcome.status === 'WITHDRAWN',
    'Explicit cancellation maps withdrawal',
  );
  await pool.query(
    "UPDATE auctions SET status='ENDED',\"winnerId\"=NULL WHERE id='a2'",
  );
  check(
    (await service.outcome('a2', run)).auctionOutcome.status === 'UNKNOWN',
    'Ended alone does not imply unsold',
  );
  await pool.query('UPDATE simpledms_observation_states SET "outcomeRevision"=9007199254740992 WHERE "auctionId"=$1',['a2']);
  await pool.query("UPDATE auctions SET status='CANCELLED' WHERE id='a2'");
  const large=await service.outcome('a2',run);
  check(large.auctionOutcome.revision==='9007199254740993','Revision is lossless beyond JavaScript safe integer');
  check(large.auctionOutcome.sourceUpdatedAt===null,'Null source time does not prevent revision ordering');
  await pool.query("UPDATE auctions SET status='ENDED', \"winnerId\"='buyer' WHERE id='a2'");
  const correction=await service.outcome('a2',run);
  check(correction.auctionOutcome.status==='AWARDED' && BigInt(correction.auctionOutcome.revision)>BigInt(large.auctionOutcome.revision),'Genuine correction advances revision even when returning to an earlier status');
  console.log(
    JSON.stringify({ database: 'disposable-local', checks, passed: true }),
  );
})()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
