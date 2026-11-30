// GET-only Stripe reconciliation on the existing production machine.
// Append genuine observations to private analytics evidence; never alter KYC/payment status.
const app = 'carmazium-hjoh9w';
if (!process.env.FLY_API_TOKEN) throw new Error('Existing Fly access unavailable');
async function api(path, body) {
  const r = await fetch(`https://api.machines.dev/v1/apps/${app}/machines${path}`, {
    headers: { Authorization: `Bearer ${process.env.FLY_API_TOKEN}`, 'Content-Type': 'application/json' },
    method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(55000),
  });
  if (!r.ok) throw new Error(`Fly reconciliation HTTP ${r.status}`);
  return r.json();
}
const machine = (await api('?include_deleted=false')).find(m => m.state === 'started');
if (!machine || !/^[a-z0-9]+$/.test(machine.id)) throw new Error('No running machine');
const probe = async () => {
  let db;
  const out = { completed: false, evidenceRecorded: false, stage: 'initialise' };
  try {
    // Fly machine exec starts outside the Docker WORKDIR; resolve installed runtime explicitly.
    const { PrismaClient } = require('/app/node_modules/@prisma/client');
    const { randomUUID, createHash } = require('node:crypto');
    db = new PrismaClient();
    out.stage = 'configuration';
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error('Configuration unavailable');
    const stripeGet = async path => {
      const r = await fetch('https://api.stripe.com/v1/' + path, {
        headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(7000),
      });
      const data = await r.json();
      return { status: r.status, data };
    };
    out.stage = 'account';
    const account = await stripeGet('account');
    if (account.status !== 200 || typeof account.data.id !== 'string') throw new Error('Account unavailable');
    const accountFingerprint = createHash('sha256').update(account.data.id).digest('hex');
    out.stage = 'pending_checkouts';
    const rows = await db.$queryRawUnsafe(`SELECT id,"stripeCheckoutSessionId" FROM dealer_kycs WHERE status='PENDING' AND "stripeCheckoutSessionId" IS NOT NULL AND "stripeChargedAt" IS NULL ORDER BY "submittedAt" LIMIT 20`);
    for (const row of rows) {
      if (!/^cs_live_[A-Za-z0-9]+$/.test(row.stripeCheckoutSessionId)) continue;
      out.stage = 'checkout';
      const result = await stripeGet('checkout/sessions/' + encodeURIComponent(row.stripeCheckoutSessionId));
      const s = result.data;
      const evidence = { kycId: row.id, checkoutSessionId: row.stripeCheckoutSessionId, accountFingerprint,
        source: 'Stripe GET checkout session using configured production account', httpStatus: result.status,
        checkoutStatus: ['open','complete','expired'].includes(s.status) ? s.status : null,
        paymentStatus: ['paid','unpaid','no_payment_required'].includes(s.payment_status) ? s.payment_status : null,
        amountTotal: Number.isSafeInteger(s.amount_total) ? s.amount_total : null,
        currency: /^[a-z]{3}$/.test(s.currency || '') ? s.currency : null,
        livemode: typeof s.livemode === 'boolean' ? s.livemode : null,
        errorCode: ['resource_missing','api_key_expired'].includes(s.error?.code) ? s.error.code : null,
        accountOrGrantMismatchNotProofOfNonpayment: result.status !== 200 };
      out.stage = 'private_evidence';
      await db.analyticsEvent.create({data:{id:randomUUID(),type:'kyc_stripe_reconciliation',payload:evidence}});
      out.evidenceRecorded = true;
    }
    out.completed = true;
    out.stage = 'complete';
  } catch { /* Never print SDK errors, credentials, session identifiers or customer data. */ }
  finally { if (db) await db.$disconnect(); }
  process.stdout.write(JSON.stringify(out));
};
const result = await api(`/${machine.id}/exec`, { command: ['node','-e',`(${probe.toString()})()`], timeout: 50 });
if (result.exit_code !== 0) throw new Error('Reconciliation could not complete; raw output withheld');
let report;
try { report=JSON.parse(result.stdout); } catch { throw new Error('Unexpected output withheld'); }
console.log(JSON.stringify({ completed: report.completed === true, evidenceRecorded: report.evidenceRecorded === true,
  stage: ['initialise','configuration','account','pending_checkouts','checkout','private_evidence','complete'].includes(report.stage) ? report.stage : 'unknown' }));
if (!report.completed) process.exitCode=1;
