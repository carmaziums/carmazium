import { ForbiddenException, ServiceUnavailableException, Logger } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { assertAccountNotProtected, isProtectedAdmin } from './protected-admin';
import { UsersService } from './users.service';
import { AdminService } from '../admin/admin.service';
import { AuthService } from '../auth/auth.service';
import { UnverifiedAccountCleanupService } from '../tasks/unverified-account-cleanup.service';

const ownerId = '11111111-1111-4111-8111-111111111111';
const config: any = { get: () => undefined };

function fixture(protectedAccount = true) {
    const prisma: any = {
        $queryRaw: jest.fn().mockResolvedValue([{ protected: protectedAccount }]),
        user: { findUnique: jest.fn(), update: jest.fn().mockResolvedValue({ id: ownerId, role: 'ADMIN' }) },
        accountDeletionRequest: { findUnique: jest.fn(), upsert: jest.fn(), updateMany: jest.fn() },
        dealerProfile: { findUnique: jest.fn() },
        $transaction: jest.fn(),
    };
    const users = new UsersService(prisma, {} as any, config);
    const storage = jest.fn();
    const deleteUser = jest.fn();
    (users as any).supabaseAdmin = { storage: { from: storage }, auth: { admin: { deleteUser } } };
    const admin = new AdminService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    return { prisma, users, admin, storage, deleteUser };
}

describe('protected owner account enforcement', () => {
    it('reads only the server registry, with the user ID as a bound parameter', async () => {
        const f = fixture();
        await expect(isProtectedAdmin(f.prisma, ownerId)).resolves.toBe(true);
        const [sql, id] = f.prisma.$queryRaw.mock.calls[0];
        expect(sql.join('')).toContain('carmazium_security.protected_admin_accounts');
        expect(id).toBe(ownerId);
    });

    it('allows ordinary accounts', async () => {
        const f = fixture(false);
        await expect(assertAccountNotProtected(f.prisma, ownerId)).resolves.toBeUndefined();
    });

    it.each([[], undefined, [{}], [{ protected: 'false' }]])('fails closed for malformed registry results %p', async result => {
        const f = fixture();
        f.prisma.$queryRaw.mockResolvedValue(result);
        await expect(f.users.deleteAccount(ownerId)).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(f.prisma.accountDeletionRequest.findUnique).not.toHaveBeenCalled();
        expect(f.storage).not.toHaveBeenCalled();
    });

    it('fails closed when the registry cannot be queried', async () => {
        const f = fixture();
        f.prisma.$queryRaw.mockRejectedValue(new Error('database unavailable'));
        await expect(f.users.deleteAccount(ownerId)).rejects.toThrow('database unavailable');
        expect(f.prisma.accountDeletionRequest.upsert).not.toHaveBeenCalled();
        expect(f.storage).not.toHaveBeenCalled();
        expect(f.deleteUser).not.toHaveBeenCalled();
    });

    it('refuses before a completed historical journal can report deletion success', async () => {
        const f = fixture();
        f.prisma.accountDeletionRequest.findUnique.mockResolvedValue({ completedAt: new Date() });
        await expect(f.users.deleteAccount(ownerId)).rejects.toBeInstanceOf(ForbiddenException);
        expect(f.prisma.accountDeletionRequest.findUnique).not.toHaveBeenCalled();
        expect(f.prisma.accountDeletionRequest.upsert).not.toHaveBeenCalled();
        expect(f.storage).not.toHaveBeenCalled();
        expect(f.deleteUser).not.toHaveBeenCalled();
    });

    it('refuses recovery before claiming or changing a pending journal', async () => {
        const f = fixture();
        await expect(f.users.resumeAccountDeletion(ownerId)).rejects.toBeInstanceOf(ForbiddenException);
        expect(f.prisma.$queryRaw).toHaveBeenCalledTimes(1);
        expect(f.prisma.accountDeletionRequest.updateMany).not.toHaveBeenCalled();
        expect(f.storage).not.toHaveBeenCalled();
    });

    it.each(['eraseCurrentAccountStorage', 'deleteSupabaseIdentity', 'eraseAccountDatabase'])('protects the %s phase independently', async method => {
        const f = fixture();
        await expect((f.users as any)[method](ownerId, 'fixture-claim')).rejects.toBeInstanceOf(ForbiddenException);
        expect(f.prisma.user.findUnique).not.toHaveBeenCalled();
        expect(f.prisma.$transaction).not.toHaveBeenCalled();
        expect(f.storage).not.toHaveBeenCalled();
        expect(f.deleteUser).not.toHaveBeenCalled();
    });

    it.each(['banUser', 'lockUser'])('blocks explicit administrative %s before any update', async method => {
        const f = fixture();
        await expect((f.admin as any)[method](ownerId)).rejects.toBeInstanceOf(ForbiddenException);
        expect(f.prisma.user.findUnique).not.toHaveBeenCalled();
        expect(f.prisma.user.update).not.toHaveBeenCalled();
    });

    it('blocks demotion and allows retaining ADMIN', async () => {
        const f = fixture();
        await expect(f.admin.updateUserRole(ownerId, UserRole.BUYER)).rejects.toBeInstanceOf(ForbiddenException);
        expect(f.prisma.user.update).not.toHaveBeenCalled();
        await expect(f.admin.updateUserRole(ownerId, UserRole.ADMIN)).resolves.toMatchObject({ role: 'ADMIN' });
        expect(f.prisma.user.update).toHaveBeenCalledTimes(1);
    });

    it('computes the UI protection flag from the registry rather than profile input', async () => {
        const f = fixture(false);
        f.prisma.user.findUnique.mockResolvedValue({ id: ownerId, role: 'ADMIN', isProtectedAdmin: true, passwordHash: 'fixture-only' });
        await expect(f.users.getProfile(ownerId)).resolves.toEqual({ id: ownerId, role: 'ADMIN', isProtectedAdmin: false });
    });

    it('does not release a protected identity through legacy deleted-account cleanup', async () => {
        const f = fixture();
        const auth = new AuthService(f.prisma, {} as any);
        (auth as any).supabase = { auth: { admin: { deleteUser: f.deleteUser } } };
        const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        try { await (auth as any).releaseSelfDeletedIdentity(ownerId); }
        finally { log.mockRestore(); }
        expect(f.deleteUser).not.toHaveBeenCalled();
    });

    it('skips a protected identity returned by the unused-signup candidate query', async () => {
        const f = fixture();
        f.prisma.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) =>
            sql.join('').includes('expired_signups') ? [{ id: ownerId }] : [{ protected: true }]);
        const worker = new UnverifiedAccountCleanupService(f.prisma, config);
        const getUserById = jest.fn();
        (worker as any).supabaseAdmin = { auth: { admin: { getUserById, deleteUser: f.deleteUser } } };
        await expect(worker.cleanup()).resolves.toEqual({ scanned: 1, deleted: 0, skipped: 1, failed: 0, dryRun: false });
        expect(getUserById).not.toHaveBeenCalled();
        expect(f.deleteUser).not.toHaveBeenCalled();
    });
});
