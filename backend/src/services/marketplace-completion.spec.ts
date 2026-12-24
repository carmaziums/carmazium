import { BadRequestException, ConflictException } from '@nestjs/common';
import { scryptSync } from 'node:crypto';
import { completeWithProof, issueCompletionCode } from './marketplace-completion';

describe('Completion proof customer binding and terminal state', () => {
    const code = '12345678';
    const evidenceId = '12345678-1234-4234-8234-123456789abc';
    const input = {
        completionCode: code,
        completionSummary: 'Synthetic handover completed.',
        completionEvidenceIds: [evidenceId],
    };
    let tx: any, db: any, finish: jest.Mock;
    const job = () => ({
        customerId: 'customer', contractorId: 'provider', contractor: { userId: 'owner' },
        marketplaceBooking: { completionPolicyVersion: 1 }, status: 'IN_PROGRESS',
        payment: { status: 'PAID' }, completedAt: null, confirmedAt: null, serviceType: 'DELIVERY',
    });
    const challenge = (customerId: string) => ({
        id: 'challenge', customerId, expiresAt: new Date(Date.now() + 60_000),
        attempts: 0, salt: 'synthetic-salt', hash: scryptSync(code, 'synthetic-salt', 32).toString('hex'),
    });
    beforeEach(() => {
        tx = {
            $queryRaw: jest.fn().mockResolvedValueOnce([]),
            $executeRaw: jest.fn().mockResolvedValue(1),
            serviceJob: { findUnique: jest.fn().mockResolvedValue(job()) },
        };
        db = { $transaction: jest.fn(async callback => callback(tx)) };
        finish = jest.fn().mockResolvedValue({ count: 1 });
    });
    it.each(['completedAt', 'confirmedAt'])('does not issue a new code when %s is already set', async field => {
        tx.serviceJob.findUnique.mockResolvedValue({ ...job(), [field]: new Date() });
        tx.$queryRaw.mockResolvedValueOnce([{ count: 0, attempts: 0, latest: null }]);
        await expect(issueCompletionCode(db, 'customer', 'job')).rejects.toBeInstanceOf(ConflictException);
        expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
    it('refuses an otherwise valid challenge issued to a different customer', async () => {
        tx.$queryRaw.mockResolvedValueOnce([challenge('former-customer')])
            .mockResolvedValueOnce([{ attempts: 0 }]).mockResolvedValueOnce([{ id: evidenceId, kind: 'PHOTO' }]);
        await expect(completeWithProof(db, 'provider', 'job', 'owner', input, finish)).rejects.toBeInstanceOf(ConflictException);
        expect(finish).not.toHaveBeenCalled();
        expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
    it('requires a string code at the service boundary before starting a transaction', async () => {
        await expect(completeWithProof(db, 'provider', 'job', 'owner', { ...input, completionCode: 12345678 as any }, finish))
            .rejects.toBeInstanceOf(BadRequestException);
        expect(db.$transaction).not.toHaveBeenCalled();
    });
    it('preserves completion with a matching customer, valid code and handover evidence', async () => {
        tx.$queryRaw.mockResolvedValueOnce([challenge('customer')])
            .mockResolvedValueOnce([{ attempts: 0 }]).mockResolvedValueOnce([{ id: evidenceId, kind: 'PHOTO' }]);
        await expect(completeWithProof(db, 'provider', 'job', 'owner', input, finish)).resolves.toEqual({ count: 1 });
        expect(finish).toHaveBeenCalledWith(tx);
        expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
    });
});
