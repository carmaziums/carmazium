import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ServicesService } from './services.service';

const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
integration('Bank disputes: canonical replay and stale-response preservation in PostgreSQL', () => {
    let db: PrismaService;
    beforeAll(() => {
        const url = new URL(process.env.DATABASE_URL || '');
        if (url.hostname !== '127.0.0.1' || url.port !== '5432' || url.pathname !== '/carmazium_damage_qa') throw Error('Disposable local QA only');
        db = new PrismaService();
    });
    afterAll(async () => { await db?.$disconnect(); });
    async function isolated(action: (f: any) => Promise<void>) {
        const marker = randomUUID(), rollback = Error('Owned bank-dispute fixture rollback');
        const emails = ['customer', 'provider'].map(role => 'bank-qa-' + role + '-' + marker + '@invalid.example');
        try {
            await db.$transaction(async tx => {
                const customer = await tx.user.create({ data: { email: emails[0], passwordHash: 'synthetic', role: 'BUYER' } });
                const owner = await tx.user.create({ data: { email: emails[1], passwordHash: 'synthetic', role: 'DEALER', stripeConnectAccountId: 'acct_synthetic_' + marker } });
                const provider = await tx.contractorProfile.create({ data: { userId: owner.id, serviceTypes: ['DELIVERY'], certifications: [] } });
                const job = await tx.serviceJob.create({ data: { customerId: customer.id, contractorId: provider.id, serviceType: 'DELIVERY', title: 'Synthetic bank dispute QA', status: 'COMPLETED', expiresAt: new Date(Date.now() + 86400000), startedAt: new Date(Date.now()-60000), completedAt: new Date() } });
                const payment = await tx.servicePayment.create({ data: { jobId: job.id, customerId: customer.id, contractorId: provider.id, grossPence: 10000, platformFeeRate: 0.09, platformFeePence: 900, contractorPence: 9100, status: 'PAID', stripePaymentIntentId: 'pi_synthetic_' + marker } });
                let seq = 0;
                const client = new Proxy(tx, { get(target, key) {
                    if (key !== '$transaction') return Reflect.get(target, key);
                    return async (fn: any) => {
                        const savepoint = 'bank_review_' + (++seq);
                        await tx.$executeRawUnsafe('SAVEPOINT ' + savepoint);
                        try { const value = await fn(tx); await tx.$executeRawUnsafe('RELEASE SAVEPOINT ' + savepoint); return value; }
                        catch (e) { await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT ' + savepoint); throw e; }
                    };
                } });
                const stripe = { disputes: { retrieve: jest.fn() }, transfers: { create: jest.fn(), createReversal: jest.fn() }, refunds: { create: jest.fn() } };
                const service = new ServicesService(client as any, {} as any, {} as any, { getStripeClient: async () => stripe } as any, {} as any);
                const notify = jest.spyOn(service as any, 'notifyAdmins').mockResolvedValue(undefined);
                const canonical = { id: 'dp_synthetic_' + marker, payment_intent: payment.stripePaymentIntentId, status: 'needs_response' };
                stripe.disputes.retrieve.mockResolvedValue(canonical);
                const state = async () => ({ job: await tx.serviceJob.findUnique({ where: { id: job.id } }), payment: await tx.servicePayment.findUnique({ where: { id: payment.id } }) });
                await action({ tx, service, stripe, notify, canonical, state, job, payment });
                expect(stripe.transfers.create).not.toHaveBeenCalled();
                expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
                expect(stripe.refunds.create).not.toHaveBeenCalled();
                throw rollback;
            }, { timeout: 30000 });
        } catch (e) { if (e !== rollback) throw e; }
        expect(await db.user.count({ where: { email: { in: emails } } })).toBe(0);
    }
    it('duplicate canonical status leaves audit timestamps and administrator alerts unchanged', async () => isolated(async f => {
        await f.service.reconcileSettlementEvent('charge.dispute.created', { id: f.canonical.id });
        const first = await f.state();
        await f.service.reconcileSettlementEvent('charge.dispute.updated', { id: f.canonical.id });
        expect(await f.state()).toEqual(first);
        expect(f.notify).toHaveBeenCalledTimes(1);
    }));
    it('duplicate won notification cannot reopen an administrator-resolved released job', async () => isolated(async f => {
        f.stripe.disputes.retrieve.mockResolvedValue({ ...f.canonical, status: 'won' });
        await f.service.reconcileSettlementEvent('charge.dispute.closed', { id: f.canonical.id });
        await f.tx.serviceJob.update({ where: { id: f.job.id }, data: { status: 'RELEASED', cancelReason: 'Reviewed bank win' } });
        await f.tx.servicePayment.update({ where: { id: f.payment.id }, data: { status: 'RELEASED', stripeTransferId: 'tr_synthetic_' + f.payment.id, releasedAt: new Date() } });
        const resolved = await f.state();
        await f.service.reconcileSettlementEvent('charge.dispute.closed', { id: f.canonical.id });
        expect(await f.state()).toEqual(resolved);
        expect(f.notify).toHaveBeenCalledTimes(1);
    }));
    it('a stale discovery response cannot overwrite a newer canonical bank decision', async () => isolated(async f => {
        const won = { ...f.canonical, status: 'won' };
        f.stripe.disputes.retrieve.mockImplementationOnce(async () => {
            // Another worker completed reconciliation while this API response was delayed.
            await f.tx.servicePayment.update({ where: { id: f.payment.id }, data: { externalDisputeId: won.id, externalDisputeStatus: won.status } });
            await f.tx.serviceJob.update({ where: { id: f.job.id }, data: { status: 'DISPUTED', cancelReason: 'Bank payment dispute: won' } });
            return f.canonical;
        }).mockResolvedValue(won);
        await f.service.reconcileSettlementEvent('charge.dispute.updated', { id: f.canonical.id });
        expect((await f.state()).payment.externalDisputeStatus).toBe('won');
        expect(f.notify).not.toHaveBeenCalled();
    }));
    it('retains an existing customer dispute reason while recording the bank hold', async () => isolated(async f => {
        await f.tx.serviceJob.update({ where: { id: f.job.id }, data: { status: 'DISPUTED', cancelReason: 'Customer reports incomplete delivery' } });
        await f.service.reconcileSettlementEvent('charge.dispute.created', { id: f.canonical.id });
        expect((await f.state()).job.cancelReason).toBe('Customer reports incomplete delivery');
        expect((await f.state()).payment.externalDisputeStatus).toBe('needs_response');
    }));
    it('a canonical retrieval failure changes no job, payment or notification', async () => isolated(async f => {
        const before = await f.state();
        f.stripe.disputes.retrieve.mockRejectedValue(Error('Synthetic Stripe unavailable'));
        await expect(f.service.reconcileSettlementEvent('charge.dispute.updated', { id: f.canonical.id })).rejects.toThrow('Synthetic Stripe unavailable');
        expect(await f.state()).toEqual(before);
        expect(f.notify).not.toHaveBeenCalled();
    }));
    it.each(['CANCELLED', 'EXPIRED'])('records bank status without reopening a %s job', async status => isolated(async f => {
        await f.tx.serviceJob.update({ where: { id: f.job.id }, data: { status } });
        const before = (await f.state()).job;
        await f.service.reconcileSettlementEvent('charge.dispute.created', { id: f.canonical.id });
        expect((await f.state()).job).toEqual(before);
        expect((await f.state()).payment.externalDisputeStatus).toBe('needs_response');
    }));

    it('a locked canonical refresh failure rolls back without changing the prior decision', async () => isolated(async f => {
        const before = await f.state();
        f.stripe.disputes.retrieve.mockResolvedValueOnce(f.canonical).mockRejectedValueOnce(Error('Synthetic refresh timeout'));
        await expect(f.service.reconcileSettlementEvent('charge.dispute.updated', { id: f.canonical.id })).rejects.toThrow('Synthetic refresh timeout');
        expect(await f.state()).toEqual(before);
        expect(f.stripe.disputes.retrieve).toHaveBeenLastCalledWith(f.canonical.id, { timeout: 4000, maxNetworkRetries: 0 });
        expect(f.notify).not.toHaveBeenCalled();
    }));
    it('a mismatched canonical payment cannot mutate the discovered job', async () => isolated(async f => {
        const before = await f.state();
        f.stripe.disputes.retrieve.mockResolvedValueOnce(f.canonical).mockResolvedValueOnce({ ...f.canonical, payment_intent: 'pi_unrelated' });
        await expect(f.service.reconcileSettlementEvent('charge.dispute.updated', { id: f.canonical.id })).rejects.toThrow('identity');
        expect(await f.state()).toEqual(before);
        expect(f.notify).not.toHaveBeenCalled();
    }));
    it('concurrent database transactions serialize canonical reads on the same job row', async () => {
        const marker = randomUUID(), emails = ['c', 'p'].map(role => 'bank-lock-' + role + '-' + marker + '@invalid.example');
        let fixture: any, first: Promise<any> | undefined, second: Promise<any> | undefined;
        const gate = () => { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; };
        const insideFirst = gate(), allowFirst = gate(), secondStarted = gate();
        try {
            fixture = await db.$transaction(async tx => {
                const c = await tx.user.create({ data: { email: emails[0], passwordHash: 'synthetic', role: 'BUYER' } });
                const p = await tx.user.create({ data: { email: emails[1], passwordHash: 'synthetic', role: 'DEALER' } });
                const provider = await tx.contractorProfile.create({ data: { userId: p.id, serviceTypes: [], certifications: [] } });
                const job = await tx.serviceJob.create({ data: { customerId: c.id, contractorId: provider.id, serviceType: 'DELIVERY', title: 'Synthetic row lock QA', status: 'COMPLETED', expiresAt: new Date() } });
                const payment = await tx.servicePayment.create({ data: { jobId: job.id, customerId: c.id, contractorId: provider.id, grossPence: 10000, platformFeeRate: 0.09, platformFeePence: 900, contractorPence: 9100, status: 'PAID', stripePaymentIntentId: 'pi_lock_' + marker } });
                return { job, payment, provider };
            });
            const active = { id: 'dp_lock_' + marker, payment_intent: fixture.payment.stripePaymentIntentId, status: 'needs_response' };
            const stripeA = { disputes: { retrieve: jest.fn().mockResolvedValueOnce(active).mockImplementationOnce(async () => { insideFirst.resolve(); await allowFirst.promise; return active; }) } };
            const stripeB = { disputes: { retrieve: jest.fn().mockResolvedValue({ ...active, status: 'won' }) } };
            let firstPid = 0, secondPid = 0;
            const make = (stripe: any, index: number) => {
                const client = new Proxy(db, { get(target, key) {
                    if (key !== '$transaction') return Reflect.get(target, key);
                    return (fn: any, options: any) => db.$transaction(async tx => {
                        const rows = await tx.$queryRawUnsafe<Array<{ pid: number }>>('SELECT pg_backend_pid() AS pid');
                        if (index === 1) firstPid = rows[0].pid; else { secondPid = rows[0].pid; secondStarted.resolve(); }
                        return fn(tx);
                    }, options);
                } });
                const s = new ServicesService(client as any, {} as any, {} as any, { getStripeClient: async () => stripe } as any, {} as any);
                jest.spyOn(s as any, 'notifyAdmins').mockResolvedValue(undefined);
                return s;
            };
            first = make(stripeA, 1).reconcileSettlementEvent('charge.dispute.updated', { id: active.id });
            await insideFirst.promise;
            second = make(stripeB, 2).reconcileSettlementEvent('charge.dispute.closed', { id: active.id });
            await secondStarted.promise;
            let blocked = false;
            const deadline = Date.now() + 2000;
            while (Date.now() < deadline) {
                const rows = await db.$queryRawUnsafe<Array<{ pids: number[] }>>('SELECT pg_blocking_pids($1::int) AS pids', secondPid);
                if (rows[0].pids.includes(firstPid)) { blocked = true; break; }
                await new Promise(resolve => setTimeout(resolve, 10));
            }
            expect(blocked).toBe(true);
            expect(stripeB.disputes.retrieve).toHaveBeenCalledTimes(1);
            allowFirst.resolve();
            await Promise.all([first, second]);
            expect(stripeB.disputes.retrieve).toHaveBeenCalledTimes(2);
            expect(await db.servicePayment.findUnique({ where: { id: fixture.payment.id } })).toMatchObject({ externalDisputeStatus: 'won', grossPence: 10000, platformFeePence: 900, contractorPence: 9100, stripeTransferId: null });
        } finally {
            allowFirst.resolve();
            await Promise.allSettled([first, second].filter(Boolean));
            if (fixture) {
                await db.serviceJob.delete({ where: { id: fixture.job.id } });
                await db.contractorProfile.delete({ where: { id: fixture.provider.id } });
            }
            await db.user.deleteMany({ where: { email: { in: emails } } });
        }
        expect(await db.user.count({ where: { email: { in: emails } } })).toBe(0);
    });
});
