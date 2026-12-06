import { CapabilityStatus, ServiceType } from '@prisma/client';
import { applyExistingProfileCapability } from './capability-application';

describe('Existing-profile capability application transitions', () => {
    const row = (status = 'PENDING') => ({ id: 'cap', contractorId: 'profile', serviceType: 'DELIVERY', status, updatedAt: new Date('2026-12-01'), verificationStatus: 'VERIFIED' });
    const setup = (existing: any = null) => {
        const capability = { findUnique: jest.fn().mockResolvedValue(existing), create: jest.fn().mockResolvedValue(row()),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }) };
        return { db: { contractorCapability: capability } as any, capability };
    };
    it('creates only the requested capability under the authorised existing profile', async () => {
        const { db, capability } = setup();
        expect(await applyExistingProfileCapability(db, 'profile', ServiceType.DELIVERY)).toMatchObject({ changed: true, capability: { status: 'PENDING' } });
        expect(capability.create).toHaveBeenCalledWith({ data: { contractorId: 'profile', serviceType: 'DELIVERY' } });
    });
    it.each(['PENDING', 'APPROVED'])('preserves an existing %s application without a new notice', async status => {
        const { db, capability } = setup(row(status));
        expect(await applyExistingProfileCapability(db, 'profile', ServiceType.DELIVERY)).toMatchObject({ changed: false, capability: { status } });
        expect(capability.create).not.toHaveBeenCalled(); expect(capability.updateMany).not.toHaveBeenCalled();
    });
    it('preserves the legacy already-approved conflict response', async () => {
        const { db } = setup(row('APPROVED'));
        await expect(applyExistingProfileCapability(db, 'profile', ServiceType.DELIVERY, true)).rejects.toThrow('already approved');
    });
    it.each([false, true])('does not allow suspended self-reactivation (legacy=%s)', async legacy => {
        const { db, capability } = setup(row('SUSPENDED'));
        await expect(applyExistingProfileCapability(db, 'profile', ServiceType.DELIVERY, legacy)).rejects.toThrow('suspended');
        expect(capability.updateMany).not.toHaveBeenCalled();
    });
    it('resets only the rejected capability and invalidates stale service verification', async () => {
        const rejected = row('REJECTED'), { db, capability } = setup(rejected);
        capability.findUnique.mockResolvedValueOnce(rejected).mockResolvedValueOnce(row());
        expect(await applyExistingProfileCapability(db, 'profile', ServiceType.DELIVERY)).toMatchObject({ changed: true });
        expect(capability.updateMany).toHaveBeenCalledWith({ where: { id: 'cap', status: 'REJECTED', updatedAt: rejected.updatedAt },
            data: expect.objectContaining({ status: 'PENDING', verificationStatus: 'IN_REVIEW', verificationCompletedAt: null, verificationExpiresAt: null }) });
    });
    it.each(['APPROVED', 'PENDING'])('does not overwrite a concurrent %s decision', async status => {
        const rejected = row('REJECTED'), { db, capability } = setup(rejected);
        capability.updateMany.mockResolvedValue({ count: 0 });
        capability.findUnique.mockResolvedValueOnce(rejected).mockResolvedValueOnce(row(status));
        expect(await applyExistingProfileCapability(db, 'profile', ServiceType.DELIVERY)).toMatchObject({ changed: false, capability: { status } });
    });
    it('preserves a concurrent suspension', async () => {
        const rejected = row('REJECTED'), { db, capability } = setup(rejected);
        capability.updateMany.mockResolvedValue({ count: 0 });
        capability.findUnique.mockResolvedValueOnce(rejected).mockResolvedValueOnce(row('SUSPENDED'));
        await expect(applyExistingProfileCapability(db, 'profile', ServiceType.DELIVERY)).rejects.toThrow('suspended');
    });
    it('does not consume a newly revised rejection with an old request', async () => {
        const { db, capability } = setup(row('REJECTED')); capability.updateMany.mockResolvedValue({ count: 0 });
        await expect(applyExistingProfileCapability(db, 'profile', ServiceType.DELIVERY)).rejects.toThrow('Reload before reapplying');
    });
    it('recovers concurrent first creation without repeating the application notice', async () => {
        const { db, capability } = setup();
        capability.create.mockRejectedValue({ code: 'P2002' });
        capability.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(row());
        expect(await applyExistingProfileCapability(db, 'profile', ServiceType.DELIVERY)).toMatchObject({ changed: false });
    });
    it('does not turn unrelated database failures into successful applications', async () => {
        const { db, capability } = setup(); capability.create.mockRejectedValue(new Error('offline'));
        await expect(applyExistingProfileCapability(db, 'profile', ServiceType.DELIVERY)).rejects.toThrow('offline');
    });
    it.each([ServiceType.FINANCE, ServiceType.WARRANTY])('does not activate closed %s provider registration', async type => {
        const { db, capability } = setup();
        await expect(applyExistingProfileCapability(db, 'profile', type)).rejects.toThrow('not available');
        expect(capability.findUnique).not.toHaveBeenCalled();
    });
});
