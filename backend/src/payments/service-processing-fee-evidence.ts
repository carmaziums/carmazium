import { assertServiceCheckoutReceipt } from './service-checkout-receipt';
import { MAX_MONEY_PENCE } from '../services/marketplace-money';
import { CUSTOMER_CHARGE_POLICY } from '../services/marketplace-customer-charge';
import { PROVIDER_PROCESSING_POLICY } from '../services/marketplace-provider-fees';

export type ServiceProcessingFeeBinding = Readonly<{
    policyVersion: string | null;
    paymentId: string; jobId: string; customerId: string;
    checkoutSessionId: string; paymentIntentId: string; grossPence: number; testMode: boolean;
    // Server-side reviewed account configuration, never a request-body choice.
    // IC+ requires fee reports; a zero balance fee cannot establish zero costs.
    approvedFeeSource: 'STANDARD_CARD_BALANCE_TRANSACTION' | 'PAYMENT_FEES_REPORT' | null;
}>;
export type ServiceProcessingFeeEvidence =
    | { status: 'LEGACY_UNCHANGED' }
    | { status: 'PENDING'; reason: 'STRIPE_UNAVAILABLE' | 'BALANCE_TRANSACTION_PENDING' }
    | { status: 'REVIEW_REQUIRED'; reason: 'POLICY' | 'FEE_SOURCE' | 'BINDING' | 'PAYMENT' | 'CHARGE' | 'BALANCE_TRANSACTION' | 'FEE_BREAKDOWN' }
    | { status: 'VERIFIED'; policyVersion: typeof PROVIDER_PROCESSING_POLICY | typeof CUSTOMER_CHARGE_POLICY;
        paymentIntentId: string; chargeId: string; balanceTransactionId: string;
        currency: 'gbp'; grossPence: number; processingFeePence: number };
type FeeReader = { checkout: { sessions: { retrieve: (id: string) => Promise<unknown> } }; paymentIntents: { retrieve: (id: string, options: { expand: string[] }) => Promise<unknown> } };
const object = (value: any): value is Record<string, any> => value !== null && typeof value === 'object' && !Array.isArray(value);
const reference = (value: any) => typeof value === 'string' ? value : object(value) ? value.id : undefined;
const identifier = (value: unknown, prefix = '') => typeof value === 'string' && value.length > prefix.length && value.length <= 255 && value.startsWith(prefix);
const money = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= MAX_MONEY_PENCE;
const review = (reason: Extract<ServiceProcessingFeeEvidence, { status: 'REVIEW_REQUIRED' }>['reason']): ServiceProcessingFeeEvidence => ({ status: 'REVIEW_REQUIRED', reason });

/** Read-only evidence for the future accepted policy. No database/transfer/refund write.
 * Caller must persist provider acceptance and recheck binding under its settlement lock.
 * This returns the ORIGINAL charge fee, not a refund fee credit or a bank-payout cost.
 */
export async function readServiceProcessingFeeEvidence(stripe: FeeReader, binding: ServiceProcessingFeeBinding): Promise<ServiceProcessingFeeEvidence> {
    if (binding.policyVersion === null) return { status: 'LEGACY_UNCHANGED' };
    if (binding.policyVersion !== PROVIDER_PROCESSING_POLICY && !(binding.policyVersion === CUSTOMER_CHARGE_POLICY && binding.testMode === true)) return review('POLICY');
    if (binding.approvedFeeSource !== 'STANDARD_CARD_BALANCE_TRANSACTION') return review('FEE_SOURCE');
    if (![binding.paymentId, binding.jobId, binding.customerId].every(value => identifier(value)) ||
        !identifier(binding.checkoutSessionId, 'cs_') || !identifier(binding.paymentIntentId, 'pi_') || !money(binding.grossPence) || binding.grossPence < 1 || typeof binding.testMode !== 'boolean') return review('BINDING');
    let session: any;
    try { session = await stripe.checkout.sessions.retrieve(binding.checkoutSessionId); }
    catch { return { status: 'PENDING', reason: 'STRIPE_UNAVAILABLE' }; }
    try {
        assertServiceCheckoutReceipt(session, { id: binding.paymentId, jobId: binding.jobId, grossPence: binding.grossPence,
            stripeCheckoutSessionId: binding.checkoutSessionId, job: { customerId: binding.customerId } }, binding.testMode);
        if (session.payment_intent !== binding.paymentIntentId) return review('BINDING');
    } catch { return review('BINDING'); }
    let intent: any;
    try { intent = await stripe.paymentIntents.retrieve(binding.paymentIntentId, { expand: ['latest_charge.balance_transaction'] }); }
    catch { return { status: 'PENDING', reason: 'STRIPE_UNAVAILABLE' }; }
    if (!object(intent) || intent.object !== 'payment_intent' || intent.id !== binding.paymentIntentId ||
        intent.livemode !== !binding.testMode || intent.currency !== 'gbp' || intent.status !== 'succeeded' ||
        intent.amount !== binding.grossPence || intent.amount_received !== binding.grossPence || intent.amount_capturable !== 0) return review('PAYMENT');
    const charge = intent.latest_charge;
    if (!object(charge) || charge.object !== 'charge' || !identifier(charge.id, 'ch_') ||
        reference(charge.payment_intent) !== intent.id || charge.currency !== 'gbp' || charge.livemode !== !binding.testMode ||
        charge.amount !== binding.grossPence || charge.amount_captured !== binding.grossPence ||
        charge.paid !== true || charge.captured !== true || charge.status !== 'succeeded' ||
        charge.payment_method_details?.type !== 'card' ||
        charge.application_fee != null || charge.application_fee_amount != null || charge.transfer_data != null || charge.on_behalf_of != null) return review('CHARGE');
    const balance = charge.balance_transaction;
    if (balance === null) return { status: 'PENDING', reason: 'BALANCE_TRANSACTION_PENDING' };
    if (!object(balance) || balance.object !== 'balance_transaction' || !identifier(balance.id, 'txn_') ||
        reference(balance.source) !== charge.id || balance.type !== 'charge' || balance.currency !== 'gbp' ||
        balance.amount !== binding.grossPence || balance.exchange_rate != null || !['pending', 'available'].includes(balance.status) ||
        !money(balance.fee) || !Number.isSafeInteger(balance.net) || balance.net !== balance.amount - balance.fee) return review('BALANCE_TRANSACTION');
    if (!Array.isArray(balance.fee_details) || balance.fee_details.length > 100) return review('FEE_BREAKDOWN');
    let total = 0;
    for (const fee of balance.fee_details) {
        // Unreviewed taxes, FX, application fees and pass-through charges are not silently reassigned.
        if (!object(fee) || fee.type !== 'stripe_fee' || fee.currency !== 'gbp' || fee.application != null || !money(fee.amount)) return review('FEE_BREAKDOWN');
        total += fee.amount;
        if (!money(total)) return review('FEE_BREAKDOWN');
    }
    if (total !== balance.fee) return review('FEE_BREAKDOWN');
    return Object.freeze({ status: 'VERIFIED', policyVersion: binding.policyVersion,
        paymentIntentId: intent.id, chargeId: charge.id, balanceTransactionId: balance.id,
        currency: 'gbp', grossPence: binding.grossPence, processingFeePence: balance.fee });
}
