/* Run ONLY against an isolated database explicitly named telephone_test. */
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createHmac } = require('node:crypto');
const { Client } = require('pg');
const { PrismaService } = require('../dist/prisma/prisma.service');
const { TelephoneService } = require('../dist/telephone/telephone.service');
const url = process.env.TEST_TELEPHONE_DATABASE_URL;
if (
  !url ||
  new URL(url).pathname !== '/telephone_test' ||
  !['localhost', '127.0.0.1'].includes(new URL(url).hostname)
)
  throw new Error('Explicit isolated local telephone_test database required');
const secret = 'whsec_' + Buffer.alloc(32, 42).toString('base64');
Object.assign(process.env, {
  TELEPHONE_STORAGE_ENABLED: 'true',
  TELEPHONE_LIVE_ENABLED: 'true',
  TELEPHONE_OPENAI_API_KEY: 'synthetic-only',
  TELEPHONE_WEBHOOK_SECRET: secret,
  TELEPHONE_GATEWAY_TESTED: 'true',
  TELEPHONE_COSTS_APPROVED: 'true',
  TELEPHONE_PRIVACY_REVIEWED: 'true',
  TELEPHONE_E2E_PASSED: 'true',
  TELEPHONE_PUBLIC_NUMBER: '+441210000001',
  TELEPHONE_HUMAN_NUMBER: '+441210000002',
  TELEPHONE_GATEWAY_MAX_CALL_MICROS: '1000000',
});
function delivery(id, webhook = id) {
  const raw = Buffer.from(
      JSON.stringify({ type: 'realtime.call.incoming', data: { call_id: id } }),
    ),
    ts = String(Math.floor(Date.now() / 1000));
  return [
    raw,
    {
      'webhook-id': webhook,
      'webhook-timestamp': ts,
      'webhook-signature':
        'v1,' +
        createHmac('sha256', Buffer.alloc(32, 42))
          .update(`${webhook}.${ts}.`)
          .update(raw)
          .digest('base64'),
    },
  ];
}
(async () => {
  const sql = new Client({ connectionString: url });
  await sql.connect();
  const db = new PrismaService({ datasources: { db: { url } } });
  try {
    const version = (await sql.query('SHOW server_version')).rows[0]
      .server_version;
    await sql.query('CREATE ROLE anon; CREATE ROLE authenticated;');
    const migration = readFileSync(
      'prisma/manual-migrations/20261201_telephone_pilot.sql',
      'utf8',
    );
    await sql.query(migration);
    await sql.query(migration);
    console.log('PASS additive migration replay; PostgreSQL ' + version);
    await sql.query('SET ROLE anon');
    await assert.rejects(
      sql.query('SELECT * FROM telephone_calls'),
      /permission denied/,
    );
    await sql.query('RESET ROLE');
    console.log('PASS anonymous role cannot read telephone records');
    const one = new TelephoneService(db),
      two = new TelephoneService(db),
      operations = [];
    for (const service of [one, two]) {
      service.provider = async (id, action) => {
        operations.push([id, action]);
      };
      service.attach = () => {};
    }
    await one.configure('test-admin', {
      enabled: true,
      maxDurationSeconds: 180,
      maxConcurrentCalls: 1,
      dailyBudgetMicros: 100000000,
      monthlyBudgetMicros: 500000000,
    });
    await Promise.all([
      one.incoming(...delivery('rtc_a')),
      two.incoming(...delivery('rtc_b')),
    ]);
    assert.equal(operations.filter((x) => x[1] === 'accept').length, 1);
    assert.equal(await db.telephoneCall.count(), 1);
    console.log('PASS cross-worker concurrency admits exactly one call');
    const saved = await db.telephoneCall.findFirst();
    await two.incoming(...delivery(saved.providerCallId, 'different-webhook'));
    assert.equal(operations.filter((x) => x[1] === 'accept').length, 1);
    console.log('PASS durable replay deduplication across workers');
    const ledger = await db.telephoneBudget.aggregate({
      _sum: { reservedMicros: true },
    });
    assert.equal(ledger._sum.reservedMicros, 19000000);
    await one.end(saved.id, 'TEST_ENDED');
    assert.equal(
      (await db.telephoneCall.findUnique({ where: { id: saved.id } })).status,
      'ENDED',
    );
    await one.configure('test-admin', {
      enabled: true,
      maxDurationSeconds: 180,
      maxConcurrentCalls: 5,
      dailyBudgetMicros: 19000000,
      monthlyBudgetMicros: 19000000,
    });
    await one.incoming(...delivery('rtc_budget'));
    assert.equal(operations.filter((x) => x[1] === 'accept').length, 1);
    console.log(
      'PASS budget reservation persists after hangup and blocks new admission',
    );
    await db.telephoneCall.create({
      data: {
        id: 'ticket-call',
        providerCallId: 'rtc_ticket',
        webhookId: 'wh_ticket',
        status: 'ACTIVE',
        reservedMicros: 19000000,
        deadlineAt: new Date(Date.now() + 180000),
      },
    });
    const results = await Promise.all([
      one.executeTool('ticket-call', 'create_support_ticket', {
        category: 'TECHNICAL',
        consent: true,
      }),
      two.executeTool('ticket-call', 'create_support_ticket', {
        category: 'TECHNICAL',
        consent: true,
      }),
    ]);
    assert.equal(results[0].ticketId, results[1].ticketId);
    assert.equal(await db.telephoneTicket.count(), 1);
    console.log('PASS concurrent support request deduplication');
    await one.shutdown('test-admin');
    assert.equal(
      (await db.telephoneConfig.findUnique({ where: { id: 'singleton' } }))
        .enabled,
      false,
    );
    assert.equal(
      await db.telephoneCall.count({
        where: { status: { in: ['ACTIVE', 'ADMITTED', 'TRANSFER_REQUESTED'] } },
      }),
      0,
    );
    console.log(
      'PASS emergency shutdown persists and terminates all synthetic calls',
    );
  } finally {
    await db.$disconnect();
    await sql.end();
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
