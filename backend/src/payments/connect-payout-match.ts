import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type Stripe from 'stripe';
import type { PrismaService } from '../prisma/prisma.service';

const reference = (v: string | {id:string} | null | undefined) => typeof v === 'string' ? v : v?.id;
const review = () => new ConflictException('Payout inclusion could not be verified. Review the connected account in Stripe.');
const unavailable = () => new ServiceUnavailableException('Stripe payout lookup is unavailable. Try again later.');
async function read<T>(call:()=>Promise<T>) {
    try { return await call(); } catch { throw unavailable(); }
}
async function binding(db:PrismaService, jobId:string) {
    const p = await db.servicePayment.findUnique({where:{jobId},select:{
        id:true, stripeTransferId:true, originalTransferId:true, settlementTransferId:true, stripePaymentIntentId:true,
        contractor:{select:{user:{select:{stripeConnectAccountId:true}}}},
    }});
    if (!p) throw new NotFoundException('Payment not found.');
    const ids = [...new Set([p.stripeTransferId,p.originalTransferId,p.settlementTransferId].filter(Boolean))];
    const account = p.contractor.user.stripeConnectAccountId;
    const transfer = ids[0], intent = p.stripePaymentIntentId;
    if (!account || !/^acct_[a-zA-Z0-9]+$/.test(account) || !intent || !transfer || !transfer.startsWith('tr_') || ids.length!==1) throw review();
    return {account,transfer,intent,payment:p.id};
}

// A match identifies one credit in an automatic payout. Never allocate the
// entire payout to a single job or infer delivery to the beneficiary's bank.
export async function matchConnectPayout(db:PrismaService, stripe:Stripe, key:string|undefined, jobId:string, body:unknown) {
    if (!body || typeof body!=='object' || Object.keys(body).length!==1 ||
        !Object.prototype.hasOwnProperty.call(body,'payoutId')) throw new BadRequestException('Enter a payout reference.');
    const {payoutId} = body as {payoutId:unknown};
    if (typeof payoutId!=='string' || !/^po_[a-zA-Z0-9]{1,120}$/.test(payoutId)) throw new BadRequestException('Enter a valid Stripe payout reference.');
    if (!key || !/^(sk|rk)_(test|live)_/.test(key)) throw unavailable();
    const live = /^(sk|rk)_live_/.test(key);
    const original = await binding(db,jobId);
    const deadline = Date.now()+16000;
    function options() {
        const remaining = deadline-Date.now();
        if (remaining<=0) throw unavailable();
        return {timeout:Math.min(4000,remaining),maxNetworkRetries:0};
    }
    const scope = () => ({...options(),stripeAccount:original.account});
    const transfer = await read(()=>stripe.transfers.retrieve(original.transfer,{},options()));
    const destinationPayment = reference(transfer.destination_payment);
    if (transfer.object!=='transfer' || transfer.id!==original.transfer || transfer.livemode!==live ||
        transfer.currency!=='gbp' || !Number.isSafeInteger(transfer.amount) || transfer.amount<=0 ||
        transfer.metadata?.serviceJobId!==jobId || transfer.metadata?.servicePaymentId!==original.payment ||
        transfer.transfer_group!=='service-job-'+jobId || reference(transfer.destination)!==original.account ||
        !destinationPayment || !reference(transfer.source_transaction)) throw review();
    const intent = await read(()=>stripe.paymentIntents.retrieve(original.intent,{},options()));
    if (intent.id!==original.intent || intent.livemode!==live || intent.currency!=='gbp' || intent.status!=='succeeded' ||
        reference(intent.latest_charge)!==reference(transfer.source_transaction)) throw review();
    const current = async () => {
        const p = await read(()=>stripe.payouts.retrieve(payoutId,{},scope()));
        if (p.object!=='payout' || p.id!==payoutId || p.livemode!==live || p.currency!=='gbp' ||
            p.automatic!==true || p.reconciliation_status!=='completed' ||
            !Number.isSafeInteger(p.amount) || p.amount<=0 ||
            !['pending','in_transit','paid','failed','canceled'].includes(p.status)) throw review();
        return {status:p.status, amount:p.amount};
    };
    const initial = await current();
    const creditPence = await readUniquePayoutCredit(
        cursor => read(()=>stripe.balanceTransactions.list({payout:payoutId,limit:100,
            ...(cursor ? {starting_after:cursor} : {})},scope())),
        destinationPayment, transfer.amount);
    const latest = await current();
    if (latest.amount!==initial.amount) throw review();
    if (JSON.stringify(await binding(db,jobId))!==JSON.stringify(original)) throw review();
    return {payoutId,status:latest.status,live,creditPence,checkedAt:new Date().toISOString()};
}

// A first-page match is not unique evidence if later pages cannot be read.
// Bound the complete scan; reject inconsistent or incomplete lists rather
// than silently reporting an ambiguous credit. This is not a payout sum.
export async function readUniquePayoutCredit(
    pageReader: (cursor?: string) => Promise<Stripe.ApiList<Stripe.BalanceTransaction>>,
    destinationPayment: string, expectedAmount: number,
): Promise<number> {
    let cursor:string|undefined, creditPence:number|undefined;
    const seen = new Set<string>();
    for (let page=0;page<5;page++) {
        const rows = await pageReader(cursor);
        if (!rows || rows.object!=='list' || typeof rows.has_more!=='boolean' ||
            !Array.isArray(rows.data) || !rows.data.length || rows.data.length>100) throw review();
        for (const row of rows.data) {
            if (!row || typeof row.id!=='string' || !row.id || seen.has(row.id)) throw review();
            seen.add(row.id);
            if (reference(row.source)!==destinationPayment) continue;
            if (creditPence!==undefined || row.object!=='balance_transaction' ||
                row.currency!=='gbp' || row.amount!==expectedAmount || row.exchange_rate != null ||
                !Number.isSafeInteger(row.fee) || row.fee<0 || row.fee>row.amount ||
                !Number.isSafeInteger(row.net) || row.net!==row.amount-row.fee ||
                !['payment','charge'].includes(row.type) || row.status!=='available') throw review();
            // The API reports original gross credit only, never the net bank receipt.
            creditPence = row.amount;
        }
        if (!rows.has_more) {
            if (creditPence===undefined) throw review();
            return creditPence;
        }
        cursor = rows.data[rows.data.length-1].id;
    }
    throw review();
}
