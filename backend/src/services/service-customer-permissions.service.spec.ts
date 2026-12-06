import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { dealerWorkspaceRequests } from '../dealers/dealer-workspace-context';
import { ServiceCustomerPermissionsService } from './service-customer-permissions.service';

const scope = <T>(userId: string, action: () => T, workspace = 'dealer:business') =>
    dealerWorkspaceRequests.run({ user: { id: userId }, headers: { 'x-carmazium-workspace': workspace } }, action);
function fixture(flag: unknown = undefined) {
    const flags: Record<string, unknown> = { TRADEXCHANGE_MARKETPLACE_ENABLED: 'true', TRADEXCHANGE_STAFF_PURCHASES_ENABLED: flag };
    const membershipUpdatedAt = new Date('2026-01-01T00:00:00Z');
    const member: any = { id: 'staff-membership', userId: 'staff', updatedAt: membershipUpdatedAt,
        user: { firstName: 'Test', lastName: 'Staff', email: 'staff@invalid.example' } };
    const business = { id: 'business', userId: 'owner', companyName: 'Synthetic business', isVerified: true, deletedAt: null };
    let grant: any;
    const db: any = {
        user: { findUnique: jest.fn().mockResolvedValue({ role: 'DEALER', deletedAt: null }) },
        dealerProfile: {
            findUnique: jest.fn().mockImplementation(async ({ where }: any) => where.userId === 'owner' ? business : null),
            findFirst: jest.fn().mockResolvedValue(business),
        },
        dealerStaff: {
            findMany: jest.fn().mockImplementation(async () => [member]),
            findFirst: jest.fn().mockImplementation(async () => member),
        },
        $queryRaw: jest.fn().mockImplementation(async (query: any) =>
            query.strings.join('').includes('FROM service_customer_permissions') && grant ? [grant] : []),
        $executeRaw: jest.fn().mockImplementation(async (query: any) => {
            if (query.strings.join('').includes('INSERT INTO service_customer_permissions')) {
                const [staffId, canBook, canPay, revision, membershipUpdatedAt] = query.values;
                grant = { staffId, canBook, canPay, revision, membershipUpdatedAt };
            }
            return 1;
        }),
    };
    db.$transaction = jest.fn().mockImplementation((run: any) => run(db));
    const service = new ServiceCustomerPermissionsService(db, { get: (key: string) => flags[key] } as any);
    return { service, db, flags, member,
        team: () => scope('owner', () => service.team('owner')),
        save: (canBook: boolean, canPay: boolean, expectedRevision = 0) =>
            scope('owner', () => service.update('owner', member.id, { canBook, canPay, expectedRevision })),
        runtime: (action: 'BOOK' | 'PAY') => scope('staff', () => service.runtime('staff', action)),
    };
}

describe('owner permission status matches staff execution delegation', () => {
    it.each([undefined, null, false, true, 1, 'false', 'TRUE', ' true '])('fails closed unless the flag is exactly string true: %p', async flag => {
        const f = fixture(flag);
        expect(await f.team()).toMatchObject({ delegationActive: false });
        expect(await f.save(true, true)).toMatchObject({ delegationActive: false, canBook: true, canPay: true, revision: 1 });
        expect(await f.team()).toMatchObject({ delegationActive: false, members: [{ canBook: true, canPay: true }] });
        await expect(f.runtime('BOOK')).rejects.toThrow('not active yet');
        await expect(f.runtime('PAY')).rejects.toThrow('not active yet');
    });

    it('reports enabled delegation without granting access by role, and separates explicit booking and payment grants', async () => {
        const f = fixture('true');
        expect(await f.team()).toMatchObject({ delegationActive: true, members: [{ canBook: false, canPay: false, revision: 0 }] });
        await expect(f.runtime('BOOK')).rejects.toThrow(/owner has not granted booking access.*Manage service bookings.*switch to Personal/);
        await expect(f.runtime('PAY')).rejects.toThrow(/owner has not granted payment access.*Manage service bookings.*Make service payments/);
        expect(await f.save(true, false)).toMatchObject({ delegationActive: true, canBook: true, canPay: false, revision: 1 });
        expect(await f.runtime('BOOK')).toEqual({ actingUserId: 'staff', customerId: 'owner', isStaff: true, staffId: f.member.id, revision: 1 });
        await expect(f.runtime('PAY')).rejects.toBeInstanceOf(ForbiddenException);
        expect(await f.save(true, true, 1)).toMatchObject({ delegationActive: true, revision: 2 });
        expect(await f.runtime('PAY')).toMatchObject({ customerId: 'owner', isStaff: true, revision: 2 });
        expect(await scope('staff', () => f.service.runtime('staff', 'PAY'), 'personal')).toEqual({ actingUserId: 'staff', customerId: 'staff', isStaff: false });
    });

    it('rechecks the same flag on each response and runtime action without changing the saved grant', async () => {
        const f = fixture('true');
        await f.save(true, true);
        f.flags.TRADEXCHANGE_STAFF_PURCHASES_ENABLED = 'false';
        expect(await f.team()).toMatchObject({ delegationActive: false, members: [{ canBook: true, canPay: true, revision: 1 }] });
        await expect(f.runtime('BOOK')).rejects.toThrow('not active yet');
        f.flags.TRADEXCHANGE_STAFF_PURCHASES_ENABLED = 'true';
        expect(await f.runtime('PAY')).toMatchObject({ revision: 1, isStaff: true });
        expect(await f.save(false, false, 1)).toMatchObject({ delegationActive: true, canBook: false, canPay: false });
        await expect(f.runtime('BOOK')).rejects.toThrow('owner has not granted');
    });

    it('does not describe booking or checkout availability, which have independent gates', async () => {
        const f = fixture('true');
        for (const name of ['TRADEXCHANGE_CAPACITY_HOLDS_ENABLED', 'TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED', 'TRADEXCHANGE_SANDBOX_CHECKOUT_ENABLED']) f.flags[name] = 'false';
        await f.save(true, true);
        expect(await f.team()).toMatchObject({ delegationActive: true });
        expect(await f.runtime('PAY')).toMatchObject({ isStaff: true });
    });

    it('still rejects stale membership grants and stale revisions when delegation is enabled', async () => {
        const f = fixture('true');
        await f.save(true, true);
        f.member.updatedAt = new Date('2026-01-02T00:00:00Z');
        expect(await f.team()).toMatchObject({ delegationActive: true, members: [{ canBook: false, canPay: false, revision: 1 }] });
        await expect(f.runtime('BOOK')).rejects.toThrow('owner has not granted');
        await expect(f.save(true, true, 0)).rejects.toBeInstanceOf(ConflictException);
    });

    it('does not expose a status or save permissions when the marketplace gate is disabled', async () => {
        const f = fixture('true');
        f.flags.TRADEXCHANGE_MARKETPLACE_ENABLED = 'false';
        await expect(f.team()).rejects.toBeInstanceOf(NotFoundException);
        await expect(f.save(true, true)).rejects.toBeInstanceOf(NotFoundException);
        expect(f.db.dealerProfile.findUnique).not.toHaveBeenCalled();
        expect(f.db.$executeRaw).not.toHaveBeenCalled();
    });
});
