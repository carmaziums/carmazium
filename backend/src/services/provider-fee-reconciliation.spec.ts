import { ServicesService } from './services.service';
function setup() {
    const db = { servicePayment: { findMany: jest.fn() } };
    const payments = { isStripeInTestMode: () => true, getStripeClient: jest.fn() };
    const service = new ServicesService(db as any, {} as any, {} as any, payments as any, { get: () => 'false' } as any);
    const capture = jest.spyOn(service as any, 'captureProviderProcessingFee');
    return { db, payments, service, capture };
}
describe('Bounded accepted-provider fee evidence retry sweep', () => {
    it('selects only policy-bound received money without evidence, with matching mode and reviewed source', async () => {
        const f = setup(); f.db.servicePayment.findMany.mockResolvedValue([]);
        expect(await f.service.reconcileProviderProcessingFees()).toMatchObject({ inspected: 0 });
        expect(f.db.servicePayment.findMany).toHaveBeenCalledWith({ where: {
            status: { in: ['PAID','RELEASED','REFUNDED'] }, feePolicy: { is: { evidence: { is: null },
                approvedFeeSource: 'STANDARD_CARD_BALANCE_TRANSACTION', testMode: true } } },
            orderBy: { id: 'asc' }, take: 25, select: { id: true } });
        expect(f.payments.getStripeClient).not.toHaveBeenCalled();
    });
    it('advances beyond pending/review rows, counts results and wraps without changing any money', async () => {
        const f = setup();
        f.db.servicePayment.findMany.mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }, { id: 'c' }]).mockResolvedValue([]);
        f.capture.mockResolvedValueOnce({ status: 'VERIFIED' }).mockResolvedValueOnce({ status: 'PENDING' }).mockRejectedValueOnce(Error('Synthetic database outage'));
        expect(await f.service.reconcileProviderProcessingFees()).toEqual({ skipped: false, inspected: 3, verified: 1, pending: 1, review: 1 });
        await f.service.reconcileProviderProcessingFees();
        expect(f.db.servicePayment.findMany.mock.calls[1][0].where.id).toEqual({ gt: 'c' });
        await f.service.reconcileProviderProcessingFees();
        expect(f.db.servicePayment.findMany.mock.calls[2][0].where.id).toBeUndefined();
    });
    it('prevents overlapping sweeps and clears the running guard after a query failure', async () => {
        const f = setup(); let finish!: (value: any) => void;
        f.db.servicePayment.findMany.mockImplementationOnce(() => new Promise(r => { finish = r; }));
        const first = f.service.reconcileProviderProcessingFees();
        expect(await f.service.reconcileProviderProcessingFees()).toMatchObject({ skipped: true });
        expect(f.db.servicePayment.findMany).toHaveBeenCalledTimes(1);
        finish([]); await first;
        f.db.servicePayment.findMany.mockRejectedValueOnce(Error('Synthetic database outage'));
        await expect(f.service.reconcileProviderProcessingFees()).rejects.toThrow('Synthetic database outage');
        f.db.servicePayment.findMany.mockResolvedValueOnce([]);
        expect(await f.service.reconcileProviderProcessingFees()).toMatchObject({ skipped: false });
    });
});
