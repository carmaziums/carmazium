import { AccountDeletionRecoveryService } from './account-deletion-recovery.service';

describe('account deletion recovery worker', () => {
    it('reads only bounded due/unclaimed work and continues after one failed request', async () => {
        const prisma: any = { accountDeletionRequest: { findMany: jest.fn().mockResolvedValue([
            { userId: 'completed' }, { userId: 'failed' }, { userId: 'other-claimant' },
        ]) } };
        const users: any = { resumeAccountDeletion: jest.fn()
            .mockResolvedValueOnce({ success: true })
            .mockRejectedValueOnce(new Error('injected cleanup failure'))
            .mockResolvedValueOnce(null) };
        const worker = new AccountDeletionRecoveryService(prisma, users);
        await expect(worker.retryPending()).resolves.toEqual({ scanned: 3, completed: 1, deferred: 2 });
        expect(prisma.accountDeletionRequest.findMany).toHaveBeenCalledWith({
            where: { completedAt: null, nextAttemptAt: { lte: expect.any(Date) }, OR: [{ leaseUntil: null }, { leaseUntil: { lte: expect.any(Date) } }] },
            select: { userId: true }, orderBy: [{ nextAttemptAt: 'asc' }, { requestedAt: 'asc' }], take: 5,
        });
        expect(users.resumeAccountDeletion).toHaveBeenCalledTimes(3);
    });

    it('fails closed if migration/database access is unavailable', async () => {
        const prisma: any = { accountDeletionRequest: { findMany: jest.fn().mockRejectedValue(new Error('missing private table')) } };
        const users: any = { resumeAccountDeletion: jest.fn() };
        const worker = new AccountDeletionRecoveryService(prisma, users);
        await expect(worker.handleRetries()).resolves.toBeUndefined();
        expect(users.resumeAccountDeletion).not.toHaveBeenCalled();
    });
});
