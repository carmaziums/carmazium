import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import type Stripe from 'stripe';
import type { PrismaService } from '../prisma/prisma.service';

const events = new Set(['payout.created', 'payout.updated', 'payout.paid', 'payout.failed', 'payout.canceled']);
const unavailable = () => new ServiceUnavailableException('Connected payout review unavailable.');

// A connected payout may combine multiple transfers and unrelated activity.
// Never infer a booking allocation, change settlement, or retry money movement here.
export async function observeConnectPayout(db: PrismaService, config: ConfigService,
    client: () => Promise<Stripe>, raw: Buffer, signature: string) {
    if (config.get('TRADEXCHANGE_PAYOUT_MONITOR_ENABLED') !== 'true') throw new NotFoundException();
    const secret = config.get<string>('TRADEXCHANGE_CONNECT_PAYOUT_WEBHOOK_SECRET');
    const key = config.get<string>('STRIPE_SECRET_KEY') ?? '';
    if (!secret?.startsWith('whsec_') || secret === config.get('STRIPE_WEBHOOK_SECRET') ||
        !/^(sk|rk)_(test|live)_/.test(key)) throw unavailable();
    const live = /^(sk|rk)_live_/.test(key);
    const stripe = await client();
    let event: Stripe.Event;
    try {
        if (!Buffer.isBuffer(raw) || !signature) throw Error();
        event = stripe.webhooks.constructEvent(raw, signature, secret);
    } catch { throw new BadRequestException('Invalid payout signature.'); }
    const received = { received: true };
    if (!events.has(event.type) || event.livemode === !live) return received;
    const account = event.account;
    const object = event.data.object as Stripe.Payout;
    if (event.livemode !== live || !account || !/^acct_[a-zA-Z0-9]+$/.test(account) ||
        object?.object !== 'payout' || object.livemode !== live || !/^po_[a-zA-Z0-9]+$/.test(object.id) ||
        !Number.isSafeInteger(object.amount) || object.amount === 0 ||
        typeof object.currency !== 'string' || !/^[a-z]{3}$/.test(object.currency))
        throw new BadRequestException('Invalid connected payout.');
    const owner = await db.user.findUnique({ where: { stripeConnectAccountId: account }, select: { id: true } });
    if (!owner || !await db.servicePayment.findFirst({
        where: { contractor: { userId: owner.id }, OR: [
            { stripeTransferId: { startsWith: 'tr_' } }, { originalTransferId: { startsWith: 'tr_' } },
            { settlementTransferId: { startsWith: 'tr_' } },
        ] }, select: { id: true },
    })) return received;
    // Late and duplicate events must consult Stripe in the connected account scope.
    let payout: Stripe.Payout;
    try { payout = await stripe.payouts.retrieve(object.id, {}, { stripeAccount: account, timeout: 4000, maxNetworkRetries: 0 }); }
    catch { throw unavailable(); }
    if (payout.id !== object.id || payout.object !== 'payout' || payout.livemode !== live ||
        payout.amount !== object.amount || payout.currency !== object.currency) throw unavailable();
    // Do not acknowledge a terminal event while the read API still shows an
    // earlier state. A paid payout can subsequently fail.
    if ((event.type === 'payout.failed' && payout.status !== 'failed') ||
        (event.type === 'payout.canceled' && payout.status !== 'canceled') ||
        (event.type === 'payout.paid' && !['paid','failed'].includes(payout.status))) throw unavailable();
    if (payout.status === 'pending' || payout.status === 'in_transit') return received;
    const status = payout.status;
    if (!['failed','canceled','paid'].includes(status)) throw unavailable();
    const admins = await db.user.findMany({ where: { role: 'ADMIN', deletedAt: null, isEmailVerified: true }, select: { id: true } });
    if (!admins.length) throw unavailable();
    const mode = live ? 'Live' : 'Test';
    // Negative payouts can represent funding of a negative Stripe balance, not supplier bank credit.
    const direction = payout.amount < 0 ? 'negative payout (balance funding)' : 'payout';
    const action = payout.amount < 0
        ? 'Review the balance funding in Stripe. Do not treat this as supplier bank credit or repeat a booking transfer.'
        : status === 'paid'
            ? 'Reconcile the payout against its balance entries. Check Stripe for later changes.'
            : 'Review the destination and balance in Stripe before considering any retry. Do not repeat the booking transfer.';
    await db.notification.createMany({ skipDuplicates: true, data: admins.map(admin => {
        const digest = createHash('sha256').update(JSON.stringify(['connect-payout',live,account,payout.id,status,admin.id])).digest('hex');
        const id = [digest.slice(0,8),digest.slice(8,12),'8'+digest.slice(13,16),'a'+digest.slice(17,20),digest.slice(20,32)].join('-');
        return { id, userId: admin.id, type: 'SYSTEM', title: mode+' Stripe '+direction+' reported '+status,
            message: 'Stripe reported '+status+' for '+payout.id+' on '+account+'. '+action+' A payout may cover several transactions.',
            data: { kind: 'CONNECT_PAYOUT_OBSERVATION', account, payoutId: payout.id, status, live } };
    }) });
    return received;
}
