import { ChatService } from './chat.service';
import { ChatGateway } from './chat.gateway';
import { ChatController } from './chat.controller';
import { dealerWorkspaceRequests, requestedDealerWorkspace } from '../dealers/dealer-workspace-context';

describe('Service room live subscriber discovery', () => {
    const room = (details: any = { purchaseWorkspace: 'dealer:buying-business' }) => ({
        context: 'SERVICE_JOB', deletedAt: null, initiatorId: 'customer', participantId: 'provider',
        serviceJob: { customerId: 'customer', contractor: { userId: 'provider' },
            marketplaceBooking: { hold: { quotation: { customerId: 'customer', details } } } },
    });
    const setup = (value: any = room()) => {
        const prisma: any = {
            chatRoom: { findUnique: jest.fn().mockResolvedValue(value) },
            dealerStaff: { findMany: jest.fn().mockResolvedValue([
                { userId: 'customer-staff' }, { userId: 'provider-staff' }, { userId: 'customer-staff' },
            ]) },
        };
        const service = new ChatService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
        return { prisma, service };
    };
    it('limits active candidate membership to the quoted customer business and canonical provider', async () => {
        const { prisma, service } = setup();
        expect(await service.getServiceRoomSubscriberCandidates('room')).toEqual([
            'customer', 'provider', 'customer-staff', 'provider-staff',
        ]);
        expect(prisma.dealerStaff.findMany).toHaveBeenCalledWith({
            where: { isActive: true, user: { deletedAt: null },
                dealerProfile: { deletedAt: null, user: { deletedAt: null }, OR: [
                    { userId: 'provider' }, { id: 'buying-business', userId: 'customer' },
                ] } },
            select: { userId: true },
        });
    });
    it.each([null, {}, { purchaseWorkspace: 'personal' }, { purchaseWorkspace: 'dealer:' },
        { purchaseWorkspace: 123 }])('does not infer a customer business from unscoped purchase details %p', async details => {
        const { prisma, service } = setup(room(details));
        await service.getServiceRoomSubscriberCandidates('room');
        expect(prisma.dealerStaff.findMany.mock.calls[0][0].where.dealerProfile.OR).toEqual([{ userId: 'provider' }]);
    });
    it('keeps legacy jobs and quotations for another customer owner-only on the customer side', async () => {
        const legacy = room();
        legacy.serviceJob.marketplaceBooking = null as any;
        const { prisma, service } = setup(legacy);
        await service.getServiceRoomSubscriberCandidates('room');
        const changed = room();
        changed.serviceJob.marketplaceBooking.hold.quotation.customerId = 'other-customer';
        prisma.chatRoom.findUnique.mockResolvedValue(changed);
        await service.getServiceRoomSubscriberCandidates('room');
        for (const [args] of prisma.dealerStaff.findMany.mock.calls) {
            expect(args.where.dealerProfile.OR).toEqual([{ userId: 'provider' }]);
        }
    });
    it.each(['missing', 'deleted', 'wrong-context', 'changed-customer', 'changed-provider', 'unassigned'])(
        'does not discover any subscribers for a %s room', async scenario => {
            const value: any = room();
            if (scenario === 'deleted') value.deletedAt = new Date();
            if (scenario === 'wrong-context') value.context = 'RETAIL';
            if (scenario === 'changed-customer') value.serviceJob.customerId = 'other';
            if (scenario === 'changed-provider') value.serviceJob.contractor.userId = 'other';
            if (scenario === 'unassigned') value.serviceJob.contractor = null;
            const { prisma, service } = setup(scenario === 'missing' ? null : value);
            expect(await service.getServiceRoomSubscriberCandidates('room')).toEqual([]);
            expect(prisma.dealerStaff.findMany).not.toHaveBeenCalled();
        });
});

describe('Service room subscriptions use each connected socket authority', () => {
    const peer = (id: string, userId: string, workspace: string) => {
        const rooms = new Set<string>([`user:${userId}`]);
        return { id, data: { userId, workspace }, rooms, emit: jest.fn(),
            join: jest.fn(async (room: string) => { rooms.add(room); }),
            leave: jest.fn(async (room: string) => { rooms.delete(room); }) };
    };
    let service: any, gateway: ChatGateway, sockets: ReturnType<typeof peer>[], allowed: Set<string>, query: jest.Mock;
    beforeEach(() => {
        allowed = new Set(['customer:dealer:buy', 'provider:dealer:sell', 'staff:dealer:buy']);
        sockets = [
            peer('customer', 'customer', 'dealer:buy'), peer('provider-remote', 'provider', 'dealer:sell'),
            peer('staff-remote', 'staff', 'dealer:buy'), peer('staff-personal', 'staff', 'personal'),
            peer('staff-own', 'staff', 'dealer:own'), peer('staff-other-employer', 'staff', 'dealer:other'),
            peer('removed', 'removed', 'dealer:buy'), peer('unrelated', 'unrelated', 'dealer:other'),
        ];
        service = {
            getServiceRoomSubscriberCandidates: jest.fn().mockResolvedValue(['customer', 'provider', 'staff', 'removed']),
            getRoom: jest.fn(async (roomId: string, userId: string) => {
                const workspace = requestedDealerWorkspace(userId);
                if (!allowed.has(`${userId}:${workspace}`)) throw Error('No current permission');
                return { id: roomId, viewer: userId, workspace };
            }),
        };
        gateway = new ChatGateway(service, {} as any, {} as any);
        // No local connectedUsers registry is populated: these represent adapter sockets.
        query = jest.fn((room: string) => ({ fetchSockets: async () => sockets.filter(socket => socket.rooms.has(room)) }));
        gateway.server = { in: query } as any;
    });
    it('delivers a newly opened room and later messages without staff reopening or reconnecting', async () => {
        expect(sockets.every(socket => !socket.rooms.has('room:job'))).toBe(true);
        await dealerWorkspaceRequests.run({ user: { id: 'customer' }, headers: { 'x-carmazium-workspace': 'dealer:rest' } },
            () => gateway.subscribeServiceRoom('job'));
        for (const socket of sockets.slice(0, 3)) {
            expect(socket.rooms.has('room:job')).toBe(true);
            expect(socket.emit).toHaveBeenCalledWith('room:updated', {
                id: 'job', viewer: socket.data.userId, workspace: socket.data.workspace,
            });
        }
        for (const socket of sockets.slice(3)) {
            expect(socket.join).not.toHaveBeenCalled();
            expect(socket.emit).not.toHaveBeenCalled();
        }
        expect(query.mock.calls.map(([room]) => room)).toEqual(['user:customer', 'user:provider', 'user:staff', 'user:removed']);
        await gateway.broadcastMessage('job', { id: 'first-message' });
        expect(sockets[2].emit).toHaveBeenLastCalledWith('message:new', { id: 'first-message' });
        expect(sockets.slice(3).every(socket => socket.emit.mock.calls.length === 0)).toBe(true);
    });
    it('subscribes an existing recovered room idempotently and discovers newly authorized staff', async () => {
        await gateway.subscribeServiceRoom('job');
        allowed.add('removed:dealer:buy');
        await gateway.subscribeServiceRoom('job');
        for (const socket of [sockets[2], sockets[6]]) {
            expect([...socket.rooms].filter(room => room === 'room:job')).toHaveLength(1);
            expect(socket.emit).toHaveBeenLastCalledWith('room:updated', expect.objectContaining({ id: 'job' }));
        }
    });
    it('rechecks a grant revoked during an asynchronous adapter join before disclosing the room', async () => {
        sockets[2].join.mockImplementation(async room => {
            sockets[2].rooms.add(room);
            allowed.delete('staff:dealer:buy');
        });
        await gateway.subscribeServiceRoom('job');
        expect(sockets[2].join).toHaveBeenCalled();
        expect(sockets[2].leave).toHaveBeenCalledWith('room:job');
        expect(sockets[2].emit).not.toHaveBeenCalled();
        expect(sockets[0].emit).toHaveBeenCalled();
    });
    it('stops subsequent message delivery when an already subscribed grant is revoked', async () => {
        await gateway.subscribeServiceRoom('job');
        sockets[2].emit.mockClear();
        allowed.delete('staff:dealer:buy');
        await gateway.broadcastMessage('job', { id: 'after-revocation' });
        expect(sockets[2].emit).not.toHaveBeenCalled();
        expect(sockets[2].rooms.has('room:job')).toBe(false);
    });
    it('continues subscribing other users after adapter lookup failure or socket disconnection', async () => {
        query.mockImplementation((room: string) => ({ fetchSockets: async () => {
            if (room === 'user:customer') throw Error('Adapter timeout');
            return sockets.filter(socket => socket.rooms.has(room));
        } }));
        sockets[1].join.mockRejectedValue(Error('Disconnected'));
        sockets[1].leave.mockRejectedValue(Error('Disconnected'));
        await expect(gateway.subscribeServiceRoom('job')).resolves.toBeUndefined();
        expect(sockets[1].emit).not.toHaveBeenCalled();
        expect(sockets[2].emit).toHaveBeenCalled();
    });
    it.each([false, true])('does not publish a room blocked before or during join (during=%p)', async during => {
        service.getServiceRoomSubscriberCandidates.mockResolvedValue(['staff']);
        service.getRoom.mockImplementation(async (_roomId: string, userId: string) => {
            if (requestedDealerWorkspace(userId) !== 'dealer:buy') throw Error('Wrong workspace');
            return { id: 'job', chatBlocked: !during || sockets[2].rooms.has('room:job') };
        });
        await gateway.subscribeServiceRoom('job');
        expect(sockets[2].rooms.has('room:job')).toBe(false);
        expect(sockets[2].emit).not.toHaveBeenCalled();
    });
    it('rejects mismatched socket identities returned for a candidate user', async () => {
        service.getServiceRoomSubscriberCandidates.mockResolvedValue(['customer']);
        query.mockReturnValue({ fetchSockets: async () => [sockets[2]] });
        await gateway.subscribeServiceRoom('job');
        expect(service.getRoom).not.toHaveBeenCalled();
        expect(sockets[2].join).not.toHaveBeenCalled();
    });
    it('fails closed when candidate discovery is unavailable', async () => {
        service.getServiceRoomSubscriberCandidates.mockRejectedValue(Error('Database unavailable'));
        await expect(gateway.subscribeServiceRoom('job')).resolves.toBeUndefined();
        expect(query).not.toHaveBeenCalled();
        expect(sockets.every(socket => socket.emit.mock.calls.length === 0)).toBe(true);
    });
});

describe('Service room REST subscription ordering', () => {
    it('waits for recipient subscriptions before returning a created or reused room', async () => {
        let finish!: () => void;
        const subscription = new Promise<void>(resolve => { finish = resolve; });
        const room = { id: 'room', initiatorId: 'customer', participantId: 'provider' };
        const service = { findOrCreateServiceJobRoom: jest.fn().mockResolvedValue(room) };
        const gateway = { subscribeServiceRoom: jest.fn().mockReturnValue(subscription) };
        const limiter = { consumeRoomCreate: jest.fn() };
        const controller = new ChatController(service as any, gateway as any, limiter as any, {} as any);
        let returned = false;
        const response = controller.getServiceJobRoom({ id: 'staff', role: 'DEALER' }, 'job').then(result => {
            returned = true;
            return result;
        });
        await new Promise(resolve => setImmediate(resolve));
        expect(gateway.subscribeServiceRoom).toHaveBeenCalledWith('room');
        expect(returned).toBe(false);
        finish();
        expect((await response).data.room).toEqual(room);
        await controller.getServiceJobRoom({ id: 'staff', role: 'DEALER' }, 'job');
        expect(gateway.subscribeServiceRoom).toHaveBeenCalledTimes(2);
        expect(service.findOrCreateServiceJobRoom).toHaveBeenLastCalledWith('job', 'staff');
    });
});
