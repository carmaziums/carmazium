import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { UsersService } from './users.service';

// Existing erasure fixtures represent ordinary users. Protected-owner refusal
// is exercised against the real guard in protected-admin.spec.ts.
jest.mock('./protected-admin', () => ({
    assertAccountNotProtected: jest.fn().mockResolvedValue(undefined),
    isProtectedAdmin: jest.fn().mockResolvedValue(false),
}));

describe('UsersService account deletion', () => {
    function build(options?: {
        liveAuction?: boolean;
        activeBid?: boolean;
        storageError?: string;
        authError?: string;
        soldDamage?: Array<{ listingId: string; imageUrl: string }>;
        cancelledListings?: Array<{ listingId: string }>;
        copyError?: string;
    }) {
        const tx: any = {
            addressVerification: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
            notification: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
            watchlistItem: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
            analyticsEvent: { deleteMany: jest.fn().mockResolvedValue({ count: 3 }) },
            financeApplication: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
            insuranceQuote: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
            serviceLead: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
            lead: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
            sale: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
            hpiReportEmailRequest: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
            sellerReview: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
            message: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
            listing: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
            dealerKyc: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
            dealerInvite: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
            dealerStaff: {
                updateMany: jest.fn().mockResolvedValue({ count: 0 }),
                deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
            },
            dealerProfile: { update: jest.fn().mockResolvedValue({}) },
            contractorProfile: {
                findUnique: jest.fn().mockResolvedValue(null),
                update: jest.fn().mockResolvedValue({}),
            },
            contractorCapability: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
            partnerProfile: {
                findMany: jest.fn().mockResolvedValue([]),
                update: jest.fn().mockResolvedValue({}),
            },
            user: { update: jest.fn().mockResolvedValue({}) },
            // Used by the damage-evidence repoint transaction.
            damageRecord: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
            $executeRaw: jest.fn().mockResolvedValue(1),
        };

        const prisma: any = {
            user: {
                findUnique: jest.fn().mockResolvedValue({
                    id: '11111111-1111-4111-8111-111111111111',
                    email: 'person@example.com',
                    deletedAt: null,
                    profileImage: 'https://example.supabase.co/storage/v1/object/public/listings/11111111-1111-4111-8111-111111111111/profile.jpg',
                }),
            },
            listing: {
                findFirst: jest.fn().mockResolvedValue(
                    options?.liveAuction ? { id: 'listing-live' } : null,
                ),
                findMany: jest.fn().mockResolvedValue([
                    {
                        images: [
                            'https://example.supabase.co/storage/v1/object/public/listings/11111111-1111-4111-8111-111111111111/vehicle/front.jpg',
                        ],
                    },
                ]),
            },
            bid: {
                findFirst: jest.fn().mockResolvedValue(
                    options?.activeBid ? { id: 'bid-live' } : null,
                ),
            },
            dealerProfile: {
                findUnique: jest.fn().mockResolvedValue({
                    id: 'dealer-1',
                    logo: null,
                    kyc: {
                        id: 'kyc-1',
                        directorIdProofPath: 'dealer-1/directorIdProof/id.jpg',
                        proofOfAddressPath: 'dealer-1/proofOfAddress/address.jpg',
                        vatProofPath: null,
                        companyRegistrationProofPath: null,
                        paymentScreenshotPath: null,
                        directorIdProof: null,
                        proofOfAddress: null,
                        vatProof: null,
                        companyRegistrationProof: null,
                        paymentScreenshot: null,
                    },
                }),
            },
            message: {
                findMany: jest.fn().mockResolvedValue([
                    { attachmentPath: 'room-1/11111111-1111-4111-8111-111111111111/photo.jpg' },
                ]),
            },
            $queryRaw: jest.fn().mockResolvedValue([
                {
                    bucket_id: 'listings',
                    name: '11111111-1111-4111-8111-111111111111/vehicle/front.jpg',
                },
            ]),
            $transaction: jest.fn(async (fn: any) => fn(tx)),
            damageRecord: {
                findMany: jest.fn().mockResolvedValue(options?.soldDamage ?? []),
            },
            saleCancellationRequest: {
                findMany: jest.fn().mockResolvedValue(options?.cancelledListings ?? []),
            },
        };

        const config: any = {
            get: jest.fn(() => undefined),
        };
        const service = new UsersService(prisma, {} as any, config);

        const remove = jest.fn().mockResolvedValue(
            options?.storageError ? { error: { message: options.storageError } } : { error: null },
        );
        let authExists = true;
        const deleteUser = jest.fn(async () => {
            if (options?.authError) return { error: { message: options.authError } };
            authExists = false;
            // Simulate the existing Auth trigger independently of the final
            // application transaction; its effect survives a later rollback.
            const user = await prisma.user.findUnique({});
            user.deletedAt = new Date();
            user.profileImage = null;
            return { error: null };
        });
        const getUserById = jest.fn(async () => authExists
            ? { data: { user: { id: '11111111-1111-4111-8111-111111111111' } }, error: null }
            : { data: { user: null }, error: { code: 'user_not_found', message: 'User not found' } });
        const copy = jest.fn().mockResolvedValue(
            options?.copyError ? { error: { message: options.copyError } } : { data: {}, error: null },
        );
        const getPublicUrl = jest.fn((path: string) => ({
            data: { publicUrl: `https://example.supabase.co/storage/v1/object/public/listings/${path}` },
        }));
        (service as any).supabaseAdmin = {
            storage: { from: jest.fn(() => ({ remove, copy, getPublicUrl })) },
            auth: { admin: { deleteUser, getUserById } },
        };

        // A process-independent journal fixture. Actual SQL/locking is checked
        // separately against disposable PostgreSQL, not simulated here.
        let request: any = null;
        const journal: any = {
            findUnique: jest.fn(async () => request ? { ...request } : null),
            upsert: jest.fn(async ({ create }: any) => {
                request ??= {
                    userId: create.userId, phase: 'STORAGE', requestedAt: new Date(), updatedAt: new Date(),
                    completedAt: null, attempts: 0, nextAttemptAt: new Date(), claimToken: null,
                    leaseUntil: null, lastFailureCode: null,
                };
                return { ...request };
            }),
            updateMany: jest.fn(async ({ where, data }: any) => {
                if (!request || Object.entries(where).some(([key, value]) => request[key] !== value)) return { count: 0 };
                Object.assign(request, data);
                return { count: 1 };
            }),
            update: jest.fn(async ({ data }: any) => {
                Object.assign(request, data);
                return { ...request };
            }),
        };
        prisma.accountDeletionRequest = journal;
        tx.accountDeletionRequest = journal;
        const claim = jest.fn(async (userId: string, token: string) => {
            if (!request || request.userId !== userId || request.completedAt
                || request.nextAttemptAt > new Date() || request.leaseUntil > new Date()) return undefined;
            Object.assign(request, { claimToken: token, leaseUntil: new Date(Date.now() + 15 * 60_000), attempts: request.attempts + 1 });
            return { ...request };
        });
        (service as any).claimDeletionRequest = claim;
        prisma.$transaction.mockImplementation(async (fn: any) => {
            const before = request ? { ...request } : null;
            try { return await fn(tx); }
            catch (error) { request = before; throw error; }
        });
        const restart = () => {
            const next = new UsersService(prisma, {} as any, config);
            (next as any).supabaseAdmin = (service as any).supabaseAdmin;
            (next as any).claimDeletionRequest = claim;
            return next;
        };
        return {
            service, prisma, tx, remove, deleteUser, getUserById, copy, journal, claim, restart,
            request: () => request,
            makeDue: () => { request.nextAttemptAt = new Date(0); },
        };
    }

    it('refuses deletion before touching Storage/Auth when the seller has a live auction', async () => {
        const { service, prisma, remove, deleteUser } = build({ liveAuction: true });

        await expect(
            service.deleteAccount('11111111-1111-4111-8111-111111111111'),
        ).rejects.toBeInstanceOf(BadRequestException);

        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
        expect(deleteUser).not.toHaveBeenCalled();
    });

    it('refuses deletion before touching Storage/Auth when the buyer has an active live bid', async () => {
        const { service, prisma, remove, deleteUser } = build({ activeBid: true });

        await expect(
            service.deleteAccount('11111111-1111-4111-8111-111111111111'),
        ).rejects.toBeInstanceOf(BadRequestException);

        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
        expect(deleteUser).not.toHaveBeenCalled();
    });

    it('removes Storage, deletes Supabase Auth and atomically anonymises application PII', async () => {
        const { service, prisma, tx, remove, deleteUser } = build();

        const result = await service.deleteAccount(
            '11111111-1111-4111-8111-111111111111',
        );

        expect(remove).toHaveBeenCalled();
        expect(deleteUser).toHaveBeenCalledWith(
            '11111111-1111-4111-8111-111111111111',
        );
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(tx.dealerKyc.deleteMany).toHaveBeenCalledWith({ where: { id: 'kyc-1' } });
        expect(tx.addressVerification.deleteMany).toHaveBeenCalled();
        expect(tx.notification.deleteMany).toHaveBeenCalled();
        expect(tx.watchlistItem.deleteMany).toHaveBeenCalled();
        expect(tx.analyticsEvent.deleteMany).toHaveBeenCalled();
        expect(tx.message.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { senderId: '11111111-1111-4111-8111-111111111111' },
                data: expect.objectContaining({ attachmentPath: null }),
            }),
        );
        expect(tx.user.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: '11111111-1111-4111-8111-111111111111' },
                data: expect.objectContaining({
                    email: 'deleted-11111111-1111-4111-8111-111111111111@deleted.carmazium.com',
                    phone: null,
                    profileImage: null,
                    location: null,
                    postcode: null,
                    bankAccountNumber: null,
                    showPublicProfile: false,
                }),
            }),
        );
        expect(result.success).toBe(true);
        expect(result.retainedRecordClasses).toContain('completed transactions and payments');
    });

    it('fails closed before Auth/database deletion if Storage cleanup fails', async () => {
        const { service, prisma, deleteUser } = build({ storageError: 'storage unavailable' });

        await expect(
            service.deleteAccount('11111111-1111-4111-8111-111111111111'),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);

        expect(deleteUser).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('does not report application deletion complete when Supabase Auth deletion fails', async () => {
        const { service, prisma } = build({ authError: 'unexpected auth failure' });

        await expect(
            service.deleteAccount('11111111-1111-4111-8111-111111111111'),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);

        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    describe('durable recovery fault injection', () => {
        const userId = '11111111-1111-4111-8111-111111111111';

        it('does no irreversible work if the request cannot be persisted', async () => {
            const f = build();
            f.journal.upsert.mockRejectedValueOnce(new Error('database unavailable'));
            await expect(f.service.deleteAccount(userId)).rejects.toThrow('database unavailable');
            expect(f.remove).not.toHaveBeenCalled();
            expect(f.deleteUser).not.toHaveBeenCalled();
        });

        it('does not remove Auth until its preceding Storage checkpoint is durable', async () => {
            const f = build();
            f.journal.updateMany.mockRejectedValueOnce(new Error('checkpoint write failed'));
            await expect(f.service.deleteAccount(userId)).rejects.toThrow('will retry automatically');
            expect(f.request().phase).toBe('STORAGE');
            expect(f.deleteUser).not.toHaveBeenCalled();
            f.makeDue();
            await expect(f.restart().resumeAccountDeletion(userId)).resolves.toMatchObject({ success: true });
            expect(f.deleteUser).toHaveBeenCalledTimes(1);
        });

        it('restarts after Auth succeeds and database cleanup fails, despite trigger-deletedAt', async () => {
            const f = build();
            f.tx.notification.deleteMany.mockRejectedValueOnce(new Error('cleanup fault'));
            await expect(f.service.deleteAccount(userId)).rejects.toThrow('will retry automatically');
            expect(f.request()).toMatchObject({ phase: 'DATABASE', completedAt: null, lastFailureCode: 'DATABASE' });
            expect((await f.prisma.user.findUnique({})).deletedAt).toBeInstanceOf(Date);
            const removals = f.remove.mock.calls.length;
            f.makeDue();
            await expect(f.restart().resumeAccountDeletion(userId)).resolves.toMatchObject({ success: true });
            expect(f.request()).toMatchObject({ phase: 'COMPLETED', claimToken: null, leaseUntil: null });
            expect(f.deleteUser).toHaveBeenCalledTimes(1);
            expect(f.remove).toHaveBeenCalledTimes(removals);
            expect(f.tx.notification.deleteMany).toHaveBeenCalledTimes(2);
        });

        it('recovers a crash after Auth removal but before the Auth checkpoint commits', async () => {
            const f = build();
            const normal = f.journal.updateMany.getMockImplementation();
            let failed = false;
            f.journal.updateMany.mockImplementation(async (args: any) => {
                if (args.data.phase === 'DATABASE' && !failed) { failed = true; throw new Error('post-Auth checkpoint fault'); }
                return normal(args);
            });
            await expect(f.service.deleteAccount(userId)).rejects.toThrow('will retry automatically');
            expect(f.request().phase).toBe('AUTH');
            const removals = f.remove.mock.calls.length;
            f.makeDue();
            await expect(f.restart().resumeAccountDeletion(userId)).resolves.toMatchObject({ success: true });
            expect(f.getUserById).toHaveBeenCalledWith(userId);
            expect(f.deleteUser).toHaveBeenCalledTimes(1);
            expect(f.remove).toHaveBeenCalledTimes(removals);
        });

        it('recovers after a database outage also prevents recording the failed attempt', async () => {
            const f = build();
            const normal = f.journal.updateMany.getMockImplementation();
            let outage = false;
            f.journal.updateMany.mockImplementation(async (args: any) => {
                if (args.data.phase === 'DATABASE') outage = true;
                if (outage) throw new Error('database offline');
                return normal(args);
            });
            await expect(f.service.deleteAccount(userId)).rejects.toThrow('will retry automatically');
            expect(f.request().phase).toBe('AUTH');
            expect(f.request().claimToken).toBeTruthy();
            f.journal.updateMany.mockImplementation(normal);
            f.request().leaseUntil = new Date(0);
            f.makeDue();
            await expect(f.restart().resumeAccountDeletion(userId)).resolves.toMatchObject({ success: true });
            expect(f.deleteUser).toHaveBeenCalledTimes(1);
        });

        it('rolls back the completion marker with failed cleanup and safely replays it', async () => {
            const f = build();
            f.journal.update.mockRejectedValueOnce(new Error('completion commit fault'));
            await expect(f.service.deleteAccount(userId)).rejects.toThrow('will retry automatically');
            expect(f.request()).toMatchObject({ phase: 'DATABASE', completedAt: null });
            f.makeDue();
            await f.restart().resumeAccountDeletion(userId);
            expect(f.request().completedAt).toBeInstanceOf(Date);
            expect(f.tx.user.update).toHaveBeenCalledTimes(2);
            expect(f.deleteUser).toHaveBeenCalledTimes(1);
        });

        it('does not repeat completed erasure after a response/process loss', async () => {
            const f = build();
            const first = await f.service.deleteAccount(userId);
            const transactions = f.prisma.$transaction.mock.calls.length;
            await expect(f.restart().deleteAccount(userId)).resolves.toEqual(first);
            expect(f.prisma.$transaction).toHaveBeenCalledTimes(transactions);
            expect(f.deleteUser).toHaveBeenCalledTimes(1);
        });

        it('allows only one live claimant across two service instances', async () => {
            const f = build();
            let release!: () => void;
            let reached!: () => void;
            const atStorage = new Promise<void>(resolve => { reached = resolve; });
            f.remove.mockImplementationOnce(() => new Promise(resolve => {
                release = () => resolve({ error: null });
                reached();
            }));
            const first = f.service.deleteAccount(userId);
            await atStorage;
            await expect(f.restart().resumeAccountDeletion(userId)).resolves.toBeNull();
            expect(f.request().attempts).toBe(1);
            release();
            await expect(first).resolves.toMatchObject({ success: true });
            expect(f.deleteUser).toHaveBeenCalledTimes(1);
        });

        it('fences a stale token before database records are touched', async () => {
            const f = build();
            await f.journal.upsert({ create: { userId } });
            Object.assign(f.request(), { phase: 'DATABASE', claimToken: 'current-owner', leaseUntil: new Date(Date.now() + 60_000) });
            await expect((f.service as any).eraseAccountDatabase(userId, 'stale-owner')).rejects.toThrow('no longer current');
            expect(f.tx.notification.deleteMany).not.toHaveBeenCalled();
            expect(f.tx.user.update).not.toHaveBeenCalled();
            expect(f.request().completedAt).toBeNull();
        });

        it('keeps a newly live bid safeguard on pre-Auth retries', async () => {
            const f = build({ authError: 'temporary Auth outage' });
            await expect(f.service.deleteAccount(userId)).rejects.toThrow('will retry automatically');
            const removals = f.remove.mock.calls.length;
            f.prisma.bid.findFirst.mockResolvedValue({ id: 'new-live-bid' });
            f.makeDue();
            await expect(f.restart().resumeAccountDeletion(userId)).rejects.toBeInstanceOf(BadRequestException);
            expect(f.request().lastFailureCode).toBe('LIVE_AUCTION');
            expect(f.remove).toHaveBeenCalledTimes(removals);
            expect(f.deleteUser).toHaveBeenCalledTimes(1);
        });

        it('refetches service-owned upload references after the stored Storage checkpoint', async () => {
            const f = build();
            const late = `${userId}/vehicle/late-upload.jpg`;
            f.prisma.listing.findMany.mockResolvedValueOnce([]).mockResolvedValue([
                { images: [`https://example.supabase.co/storage/v1/object/public/listings/${late}`] },
            ]);
            await f.service.deleteAccount(userId);
            expect(f.remove.mock.calls.flatMap((call: any[]) => call[0])).toContain(late);
            expect(f.prisma.listing.findMany).toHaveBeenCalledTimes(2);
            expect(Math.max(...f.remove.mock.invocationCallOrder)).toBeLessThan(f.deleteUser.mock.invocationCallOrder[0]);
        });

        it('rescans new files before retrying a still-present Auth identity', async () => {
            const f = build({ authError: 'temporary Auth outage' });
            await expect(f.service.deleteAccount(userId)).rejects.toThrow('will retry automatically');
            const late = `${userId}/vehicle/created-while-pending.jpg`;
            f.prisma.listing.findMany.mockResolvedValue([
                { images: [`https://example.supabase.co/storage/v1/object/public/listings/${late}`] },
            ]);
            f.deleteUser.mockResolvedValueOnce({ error: null });
            f.makeDue();
            await expect(f.restart().resumeAccountDeletion(userId)).resolves.toMatchObject({ success: true });
            expect(f.remove.mock.calls.flatMap((call: any[]) => call[0])).toContain(late);
            expect(f.getUserById).toHaveBeenCalledWith(userId);
        });

        it('caps backoff without discarding old failed requests or storing provider errors', async () => {
            const f = build();
            await f.journal.upsert({ create: { userId } });
            Object.assign(f.request(), { phase: 'DATABASE', attempts: 100 });
            f.tx.notification.deleteMany.mockRejectedValueOnce(new Error('provider secret email@example.invalid'));
            const before = Date.now();
            await expect(f.service.resumeAccountDeletion(userId)).rejects.toThrow();
            expect(f.request()).toMatchObject({ phase: 'DATABASE', attempts: 101, completedAt: null, lastFailureCode: 'DATABASE', claimToken: null });
            expect(f.request().nextAttemptAt.getTime() - before).toBeGreaterThanOrEqual(3_600_000);
            expect(f.request().nextAttemptAt.getTime() - before).toBeLessThan(3_601_000);
            expect(JSON.stringify(f.request())).not.toContain('example.invalid');
        });
    });

    describe('damage evidence of purchased vehicles', () => {
        const owner = '11111111-1111-4111-8111-111111111111';
        const base = 'https://example.supabase.co/storage/v1/object/public/listings/';
        const damageUrl = `${base}${owner}/damage/scratch.jpg`;
        const removedUrl = `${base}${owner}/damage/removed-after-sale.jpg`;
        const retained = (p: string) => `${base}retained-evidence/damage/l1/${p.replace(/\//g, '_')}`;
        const owned = [
            { bucket_id: 'listings', name: `${owner}/vehicle/front.jpg` },
            { bucket_id: 'listings', name: `${owner}/damage/scratch.jpg` },
            { bucket_id: 'listings', name: `${owner}/damage/removed-after-sale.jpg` },
        ];

        it('copies damage photos from records AND snapshots, repoints them in one transaction, then deletes originals', async () => {
            const { service, prisma, tx, remove, copy } = build({
                soldDamage: [{ listingId: 'l1', imageUrl: damageUrl }],
                cancelledListings: [{ listingId: 'l9' }],
            });
            prisma.$queryRaw
                .mockResolvedValueOnce(owned)
                .mockResolvedValueOnce([{ present: true }])
                // A damage record the seller deleted after the sale survives only in the snapshot.
                .mockResolvedValueOnce([{ listingId: 'l1', url: removedUrl }, { listingId: 'l1', url: damageUrl }]);

            await service.deleteAccount(owner);

            // Bought vehicles: a Sale exists, or a recorded sale was cancelled.
            expect(prisma.damageRecord.findMany).toHaveBeenCalledWith(expect.objectContaining({
                where: {
                    imageUrl: { not: null },
                    listing: { sellerId: owner, OR: [{ sale: { isNot: null } }, { id: { in: ['l9'] } }] },
                },
            }));
            expect(copy).toHaveBeenCalledWith(`${owner}/damage/scratch.jpg`, `retained-evidence/damage/l1/${owner}_damage_scratch.jpg`);
            expect(copy).toHaveBeenCalledWith(`${owner}/damage/removed-after-sale.jpg`, `retained-evidence/damage/l1/${owner}_damage_removed-after-sale.jpg`);
            expect(tx.damageRecord.updateMany).toHaveBeenCalledWith({
                where: { imageUrl: damageUrl }, data: { imageUrl: retained(`${owner}/damage/scratch.jpg`) },
            });
            expect(tx.$executeRaw).toHaveBeenCalledTimes(2); // one per original URL, inside the transaction
            const removed = remove.mock.calls.flatMap((c: any[]) => c[0]);
            expect(removed).toEqual(expect.arrayContaining([`${owner}/vehicle/front.jpg`, `${owner}/damage/scratch.jpg`]));
            expect(removed.some((p: string) => p.startsWith('retained-evidence/'))).toBe(false);
        });

        it('a failed repoint deletes nothing, and the retry still protects every snapshot reference', async () => {
            const first = build({ soldDamage: [{ listingId: 'l1', imageUrl: damageUrl }] });
            first.prisma.$queryRaw
                .mockResolvedValueOnce(owned)
                .mockResolvedValueOnce([{ present: true }])
                .mockResolvedValueOnce([{ listingId: 'l1', url: damageUrl }]);
            // The snapshot update fails inside the single repoint transaction.
            first.tx.$executeRaw.mockRejectedValueOnce(new Error('snapshot update failed'));
            await expect(first.service.deleteAccount(owner)).rejects.toThrow('will retry automatically');
            expect(first.remove).not.toHaveBeenCalled();
            expect(first.deleteUser).not.toHaveBeenCalled();

            // Retry. Even if the live record had already moved (simulated: no
            // record left pointing at the original), the snapshot still does,
            // so the original is copied again (copy exists) and repointed
            // before any deletion.
            const retry = build({ soldDamage: [], copyError: 'The resource already exists' });
            retry.prisma.$queryRaw
                .mockResolvedValueOnce(owned)
                .mockResolvedValueOnce([{ present: true }])
                .mockResolvedValueOnce([{ listingId: 'l1', url: damageUrl }]);
            await retry.service.deleteAccount(owner);
            expect(retry.copy).toHaveBeenCalledWith(`${owner}/damage/scratch.jpg`, `retained-evidence/damage/l1/${owner}_damage_scratch.jpg`);
            expect(retry.tx.$executeRaw).toHaveBeenCalledTimes(1);
            const repointOrder = retry.tx.$executeRaw.mock.invocationCallOrder[0];
            const removeOrder = retry.remove.mock.invocationCallOrder[0];
            expect(repointOrder).toBeLessThan(removeOrder);
        });

        it('stops before deleting anything if a damage photo cannot be copied', async () => {
            const { service, prisma, tx, remove, deleteUser } = build({
                soldDamage: [{ listingId: 'l1', imageUrl: damageUrl }],
                copyError: 'storage unavailable',
            });
            prisma.$queryRaw.mockResolvedValueOnce(owned).mockResolvedValueOnce([{ present: false }]);
            await expect(service.deleteAccount(owner)).rejects.toBeInstanceOf(ServiceUnavailableException);
            expect(remove).not.toHaveBeenCalled();
            expect(deleteUser).not.toHaveBeenCalled();
            expect(tx.damageRecord.updateMany).not.toHaveBeenCalled();
        });

        it('never copies gallery photos, and copies nothing when no vehicle was bought', async () => {
            const { service, copy, remove } = build();
            await service.deleteAccount(owner);
            expect(copy).not.toHaveBeenCalled();
            expect(remove).toHaveBeenCalled();
        });
    });
});
