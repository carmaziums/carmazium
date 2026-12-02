import { ConflictException } from '@nestjs/common';

/** Bind a signed Stripe receipt to the existing authoritative service payment.
 * A paid event alone cannot choose a different booking, amount or environment.
 */
export function assertServiceCheckoutReceipt(session: any, payment: {
    id: string; jobId: string; grossPence: number; stripeCheckoutSessionId: string | null;
    job: { customerId: string };
} | null, testMode: boolean): asserts payment is NonNullable<typeof payment> {
    const metadata = session?.metadata;
    if (!payment || session?.id !== payment.stripeCheckoutSessionId
        || metadata?.type !== 'SERVICE_JOB' || metadata.paymentId !== payment.id
        || metadata.jobId !== payment.jobId || metadata.userId !== payment.job.customerId
        || session.mode !== 'payment' || session.status !== 'complete'
        || session.payment_status !== 'paid' || typeof session.payment_intent !== 'string'
        || !session.payment_intent.startsWith('pi_')
        || !Number.isSafeInteger(session.amount_total) || session.amount_total !== payment.grossPence
        || session.currency !== 'gbp' || session.livemode !== !testMode) {
        throw new ConflictException('Service payment receipt requires reconciliation.');
    }
}
