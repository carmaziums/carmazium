import { ConflictException } from '@nestjs/common';

type ServiceCheckoutPayment = {
    id: string; jobId: string; grossPence: number; stripeCheckoutSessionId: string | null;
    job: { customerId: string };
};

/** The same binding applies before showing an open session and before settling a paid receipt. */
export function assertServiceCheckoutBinding(session: any, payment: ServiceCheckoutPayment | null, testMode: boolean): asserts payment is ServiceCheckoutPayment {
    const metadata = session?.metadata;
    if (!payment || typeof session?.id !== 'string' || session.id !== payment.stripeCheckoutSessionId
        || metadata?.type !== 'SERVICE_JOB' || metadata.paymentId !== payment.id
        || metadata.jobId !== payment.jobId || metadata.userId !== payment.job.customerId
        || session.mode !== 'payment'
        || !Number.isSafeInteger(session.amount_total) || session.amount_total !== payment.grossPence
        || session.currency !== 'gbp' || session.livemode !== !testMode) {
        throw new ConflictException('Service payment receipt requires reconciliation.');
    }
}

/** A paid event alone cannot choose a different booking, amount or environment. */
export function assertServiceCheckoutReceipt(session: any, payment: ServiceCheckoutPayment | null, testMode: boolean): asserts payment is ServiceCheckoutPayment {
    assertServiceCheckoutBinding(session, payment, testMode);
    if (session.status !== 'complete' || session.payment_status !== 'paid'
        || typeof session.payment_intent !== 'string' || !session.payment_intent.startsWith('pi_')) {
        throw new ConflictException('Service payment receipt requires reconciliation.');
    }
}
