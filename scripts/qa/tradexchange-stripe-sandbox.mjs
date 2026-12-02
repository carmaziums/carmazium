/** Opt-in real Stripe sandbox protocol check. Does not enable application checkout.
 * Run after backend build, with a test-only secret file outside the repository,
 * STRIPE_SANDBOX_ACCOUNT and STRIPE_SANDBOX_PROVIDER explicitly configured.
 * Evidence excludes credentials, customer data and checkout/client secrets.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'backend/package.json'));
const Stripe = require('stripe');
const { splitMarketplaceGross } = require(path.join(root, 'backend/dist/services/marketplace-money.js'));
if (!process.argv.includes('--confirm-sandbox-test')) throw Error('Explicit sandbox test opt-in required');
const secretFile = path.resolve(process.env.CARMAZIUM_STRIPE_SANDBOX_SECRET_FILE || 'missing');
assert(!secretFile.toLowerCase().startsWith(root.toLowerCase()+path.sep), 'Keep secrets outside repository');
const { key } = JSON.parse(fs.readFileSync(secretFile, 'utf8'));
assert(key.startsWith('sk_test_'), 'Only sandbox keys are accepted');
const expectedAccount = process.env.STRIPE_SANDBOX_ACCOUNT;
const providerId = process.env.STRIPE_SANDBOX_PROVIDER;
assert(expectedAccount && providerId, 'Explicit sandbox account and provider required');
const stripe = new Stripe(key, { apiVersion: '2026-02-25.clover' });
const [account, balance, provider] = await Promise.all([stripe.accounts.retrieve(), stripe.balance.retrieve(), stripe.accounts.retrieve(providerId)]);
assert.equal(account.id, expectedAccount); assert.equal(balance.livemode, false);
assert(provider.details_submitted && provider.payouts_enabled && provider.capabilities?.transfers === 'active');
assert.equal(provider.requirements.currently_due.length, 0);
const evidencePath = path.join(root, 'docs/trade-exchange-v2/evidence/stripe-sandbox-protocol.json');
if (fs.existsSync(evidencePath)) throw Error('Evidence already exists: inspect the existing run before repeating money simulations');
const run = 'cm-te2-sandbox-20261202';
const options = suffix => ({ idempotencyKey: `${run}-${suffix}` });
const grossPence = 20000;
const split = splitMarketplaceGross(grossPence);
assert.deepEqual(split, { platformFeePence: 1800, contractorPence: 18200 });
const parameters = { amount: grossPence, currency: 'gbp', payment_method: 'pm_card_visa', payment_method_types: ['card'], confirm: true, transfer_group: run, description: 'CarMazium TEST ONLY marketplace protocol verification', metadata: { purpose: 'isolated-sandbox-test-only', run } };
const payment = await stripe.paymentIntents.create(parameters, options('payment'));
assert.equal(payment.livemode, false); assert.equal(payment.status, 'succeeded'); assert.equal(payment.amount_received, grossPence);
const duplicatePayment = await stripe.paymentIntents.create(parameters, options('payment'));
assert.equal(duplicatePayment.id, payment.id);
const charge = await stripe.charges.retrieve(payment.latest_charge, { expand: ['balance_transaction'] });
assert.equal(charge.livemode, false); assert.equal(charge.amount, grossPence);
const transferParameters = { amount: split.contractorPence, currency: 'gbp', destination: providerId, source_transaction: charge.id, transfer_group: run, metadata: { purpose: 'isolated-sandbox-test-only', run } };
const transfer = await stripe.transfers.create(transferParameters, options('transfer'));
assert.equal(transfer.livemode, false); assert.equal(transfer.amount, split.contractorPence);
const duplicateTransfer = await stripe.transfers.create(transferParameters, options('transfer'));
assert.equal(duplicateTransfer.id, transfer.id);
const reversal = await stripe.transfers.createReversal(transfer.id, { amount: split.contractorPence }, options('reversal'));
const duplicateReversal = await stripe.transfers.createReversal(transfer.id, { amount: split.contractorPence }, options('reversal'));
assert.equal(duplicateReversal.id, reversal.id);
const refund = await stripe.refunds.create({ payment_intent: payment.id, amount: grossPence }, options('refund'));
const duplicateRefund = await stripe.refunds.create({ payment_intent: payment.id, amount: grossPence }, options('refund'));
assert.equal(duplicateRefund.id, refund.id); assert.equal(refund.status, 'succeeded');
const finalCharge = await stripe.charges.retrieve(charge.id);
const finalTransfer = await stripe.transfers.retrieve(transfer.id);
assert.equal(finalCharge.amount_refunded, grossPence); assert(finalCharge.refunded);
assert.equal(finalTransfer.amount_reversed, split.contractorPence); assert(finalTransfer.reversed);
let decline;
try { await stripe.paymentIntents.create({ ...parameters, payment_method: 'pm_card_chargeDeclined' }, options('decline')); throw Error('Expected a declined payment'); }
catch (e) { assert.equal(e.type, 'StripeCardError'); assert.equal(e.code, 'card_declined'); decline = { code: e.code, status: e.payment_intent?.status }; }
const pending = await stripe.paymentIntents.create({ amount: 5000, currency: 'gbp', payment_method_types: ['card'], metadata: { purpose: 'isolated-sandbox-test-only', run } }, options('cancel-create'));
const cancelled = await stripe.paymentIntents.cancel(pending.id, {}, options('cancel'));
assert.equal(cancelled.status, 'canceled');
const evidence = { testedAt: new Date().toISOString(), sandboxAccount: account.id, providerAccount: provider.id, livemode: false, scope: 'Stripe sandbox protocol only; not an authenticated booking, webhook delivery or bank payout test', grossPence, ...split, paymentId: payment.id, chargeId: charge.id, transferId: transfer.id, refundId: refund.id, reversalId: reversal.id, duplicatePaymentPrevented: true, duplicateTransferPrevented: true, duplicateReversalPrevented: true, duplicateRefundPrevented: true, fullRefundConfirmed: true, transferFullyReversed: true, decline, unconfirmedPaymentCancelled: true, simulatedProcessingFeePence: charge.balance_transaction && typeof charge.balance_transaction === 'object' ? charge.balance_transaction.fee : null, simulatedPlatformContributionBeforeTaxAndConnectCostsPence: charge.balance_transaction && typeof charge.balance_transaction === 'object' ? split.platformFeePence - charge.balance_transaction.fee : null, liveFeeScheduleVerified: false, applicationCheckoutEnabled: false, livePaymentsActivated: false };
fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2)+'\n');
console.log(JSON.stringify(evidence));

