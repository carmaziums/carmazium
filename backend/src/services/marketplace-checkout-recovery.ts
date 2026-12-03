import { ConflictException } from '@nestjs/common';
import type Stripe from 'stripe';
import { assertServiceCheckoutBinding } from '../payments/service-checkout-receipt';

type UnboundPayment = {
    id: string; jobId: string; grossPence: number; createdAt: Date;
    job: { customerId: string; expiresAt: Date };
};

/** Read-only, bounded recovery after Stripe creation succeeded but its local binding was lost.
 * An empty scan is NOT proof that no charge exists and must never release capacity.
 */
export async function findUnboundSandboxCheckout(stripe: Stripe, payment: UnboundPayment, now = new Date()) {
    const from = payment.createdAt.getTime(), until = now.getTime();
    if (!Number.isFinite(from) || !Number.isFinite(until) || from > until ||
        !Number.isFinite(payment.job.expiresAt.getTime())) {
        throw new ConflictException('Checkout history requires reconciliation.');
    }
    if ((await stripe.balance.retrieve()).livemode !== false) {
        throw new ConflictException('Live marketplace checkout recovery is not enabled.');
    }
    const matches = new Map<string, Stripe.Checkout.Session>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
        const result = await stripe.checkout.sessions.list({
            created: { gte: Math.max(0, Math.floor(from / 1000) - 60), lte: Math.floor(until / 1000) },
            limit: 100, ...(cursor ? { starting_after: cursor } : {}),
        });
        for (const session of result.data) {
            if (session.metadata?.paymentId !== payment.id) continue;
            assertServiceCheckoutBinding(session, { ...payment, stripeCheckoutSessionId: session.id }, true);
            if (session.expires_at !== Math.floor(payment.job.expiresAt.getTime() / 1000)) {
                throw new ConflictException('Checkout deadline requires reconciliation.');
            }
            matches.set(session.id, session);
        }
        if (matches.size > 1) throw new ConflictException('Multiple checkout sessions require reconciliation.');
        if (!result.has_more) {
            const found = [...matches.values()][0];
            if (!found) return null;
            // Refresh after pagination; the listed session may have been paid or expired meanwhile.
            const current = await stripe.checkout.sessions.retrieve(found.id);
            assertServiceCheckoutBinding(current, { ...payment, stripeCheckoutSessionId: found.id }, true);
            if (current.expires_at !== Math.floor(payment.job.expiresAt.getTime() / 1000) ||
                !['open', 'complete', 'expired'].includes(current.status ?? '')) {
                throw new ConflictException('Checkout state requires reconciliation.');
            }
            return current;
        }
        const next = result.data[result.data.length - 1]?.id;
        if (!next || cursors.has(next)) throw new ConflictException('Checkout history is incomplete. Try again shortly.');
        cursors.add(next); cursor = next;
    }
    throw new ConflictException('Checkout history exceeds automatic recovery limits. Contact support.');
}
