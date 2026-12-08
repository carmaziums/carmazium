import { ChatGateway } from './chat.gateway';
import { chatWorkspace, inChatWorkspace } from './chat-socket-workspace';
import { dealerWorkspaceRequests, requestedDealerWorkspace } from '../dealers/dealer-workspace-context';

describe('Chat socket workspace and fresh recipient authority', () => {
    const peer = (id: string, userId: string, workspace?: string) => ({ id, data: { userId, workspace },
        emit: jest.fn(), join: jest.fn(), leave: jest.fn(), disconnect: jest.fn() });
    let service: any, gateway: ChatGateway, sockets: any[], query: jest.Mock, allowed: Set<string>;
    beforeEach(() => {
        allowed = new Set(['dealer:a', 'personal', 'default']);
        service = {
            getRoom: jest.fn(async (roomId, userId) => {
                const workspace = requestedDealerWorkspace(userId) ?? 'default';
                if (!allowed.has(workspace)) throw Error('Permission revoked');
                return { id: roomId, otherUser: { id: 'counterpart' }, workspace };
            }),
            sendMessage: jest.fn(async (roomId, userId) => ({ created: true, message: {
                id: 'message', chatRoomId: roomId, senderId: userId, scope: requestedDealerWorkspace(userId) } })),
            assertCanMessageRoom: jest.fn().mockResolvedValue({}),
            markMessagesAsRead: jest.fn().mockResolvedValue(2),
            getUserRoomIds: jest.fn().mockResolvedValue(['job']),
        };
        gateway = new ChatGateway(service, { verifySupabaseToken: jest.fn().mockResolvedValue({ id: 'actor' }) } as any,
            { consumeMessage: jest.fn(), consumeTyping: jest.fn() } as any);
        sockets = [peer('work-socket', 'actor', 'dealer:a'), peer('personal-socket', 'actor', 'personal')];
        query = jest.fn().mockImplementation(() => ({ fetchSockets: async () => sockets, socketsLeave: jest.fn() }));
        gateway.server = { in: query } as any;
    });
    it('validates workspace syntax without accepting a client identity', () => {
        for (const value of ['', [], {}, 'dealer:', 'dealer:a/b', 1]) expect(() => chatWorkspace(value)).toThrow();
        expect(chatWorkspace(undefined)).toBeUndefined();
        expect(chatWorkspace('personal')).toBe('personal');
        expect(chatWorkspace('dealer:a')).toBe('dealer:a');
    });
    it('isolates concurrent socket contexts and restores the REST caller scope', async () => {
        await dealerWorkspaceRequests.run({ user: { id: 'actor' }, headers: { 'x-carmazium-workspace': 'dealer:rest' } }, async () => {
            const result = await Promise.all(sockets.map(s => inChatWorkspace(s, async () => {
                await Promise.resolve(); return requestedDealerWorkspace('actor');
            })));
            expect(result).toEqual(['dealer:a', 'personal']);
            expect(requestedDealerWorkspace('actor')).toBe('dealer:rest');
        });
        expect(requestedDealerWorkspace('actor')).toBeUndefined();
    });
    it('uses each remote recipient scope instead of the REST sender workspace', async () => {
        allowed.delete('personal');
        await dealerWorkspaceRequests.run({ user: { id: 'actor' }, headers: { 'x-carmazium-workspace': 'dealer:rest' } },
            () => gateway.broadcastMessage('job', { content: 'private' }));
        expect(sockets[0].emit).toHaveBeenCalledWith('message:new', { content: 'private' });
        expect(sockets[1].emit).not.toHaveBeenCalled();
        expect(sockets[1].leave).toHaveBeenCalledWith('room:job');
    });
    it('stops delivery after revocation even while the socket remains subscribed', async () => {
        await gateway.broadcastMessage('job', { id: 'before' });
        allowed.delete('dealer:a');
        sockets.forEach(s => s.emit.mockClear());
        await gateway.broadcastMessage('job', { id: 'after' });
        expect(sockets[0].emit).not.toHaveBeenCalled();
        expect(sockets[1].emit).toHaveBeenCalledWith('message:new', { id: 'after' });
    });
    it('does not send read receipts or typing data to a removed member', async () => {
        allowed.clear();
        await gateway.broadcastReadReceipt('job', 'sender', 2);
        await gateway.handleTypingStart(sockets[0], { roomId: 'job' });
        expect(sockets.every(s => s.emit.mock.calls.length === 0)).toBe(true);
    });
    it('joins only authorised sockets when REST opens a room for one account', async () => {
        allowed.delete('personal');
        await gateway.joinRoomForUser('actor', 'job');
        expect(query).toHaveBeenCalledWith('user:actor');
        expect(sockets[0].join).toHaveBeenCalledWith('room:job');
        expect(sockets[1].join).not.toHaveBeenCalled();
    });
    it('rehydrates personalised updates separately for each selected workspace', async () => {
        await gateway.emitRoomUpdatedToUser('actor', { id: 'job', secretFromAnotherWorkspace: true });
        expect(sockets[0].emit).toHaveBeenCalledWith('room:updated', expect.objectContaining({ workspace: 'dealer:a' }));
        expect(sockets[1].emit).toHaveBeenCalledWith('room:updated', expect.objectContaining({ workspace: 'personal' }));
        expect(sockets[0].emit.mock.calls[0][1].secretFromAnotherWorkspace).toBeUndefined();
    });
    it('binds writes to the sender and preserves actual sender identity', async () => {
        const result: any = await gateway.handleMessage(sockets[0], { roomId: 'job', content: 'Hello', clientMessageId: 'request' });
        expect(result).toMatchObject({ ok: true, duplicate: false, message: { senderId: 'actor', scope: 'dealer:a' } });
        expect(sockets[0].emit).toHaveBeenCalledTimes(1);
    });
    it('does not rebroadcast an idempotent retry', async () => {
        service.sendMessage.mockResolvedValue({ created: false, message: { id: 'existing' } });
        expect(await gateway.handleMessage(sockets[0], { roomId: 'job', content: 'Hello' } as any)).toMatchObject({ ok: true, duplicate: true });
        expect(query).not.toHaveBeenCalled();
    });
    it('returns a structured denial without broadcasting failed writes', async () => {
        service.sendMessage.mockRejectedValue(Object.assign(Error('No chat permission'), { code: 'FORBIDDEN' }));
        expect(await gateway.handleMessage(sockets[0], { roomId: 'job', content: 'Hello' } as any)).toEqual({
            ok: false, error: { code: 'FORBIDDEN', message: 'No chat permission' } });
        expect(query).not.toHaveBeenCalled();
    });
    it('prefers a verified explicit token over a different browser cookie', async () => {
        const client: any = { ...peer('new', '', undefined), handshake: { auth: { token: 'valid', workspace: 'dealer:a' }, query: {} },
            request: { session: { userId: 'cookie-account' } } };
        await gateway.handleConnection(client);
        expect(client.data.userId).toBe('actor');
        expect(client.emit).toHaveBeenCalledWith('workspace:ready', { version: 1, userId: 'actor', workspace: 'dealer:a' });
        expect(service.getUserRoomIds).toHaveBeenCalledWith('actor');
    });
    it('does not fall back to a cookie after an invalid explicit bearer token', async () => {
        (gateway as any).authService.verifySupabaseToken.mockResolvedValue(null);
        const client: any = { ...peer('new', '', undefined), handshake: { auth: { token: 'invalid' }, query: {} },
            request: { session: { userId: 'cookie-account' } } };
        await gateway.handleConnection(client);
        expect(client.disconnect).toHaveBeenCalled();
        expect(service.getUserRoomIds).not.toHaveBeenCalled();
    });
    it('denies live content in blocked rooms and when the access query fails', async () => {
        service.getRoom.mockResolvedValue({ chatBlocked: true });
        await gateway.broadcastMessage('job', { content: 'blocked' });
        service.getRoom.mockRejectedValue(Error('Database unavailable'));
        await gateway.broadcastMessage('job', { content: 'unavailable' });
        expect(sockets.every(s => s.emit.mock.calls.length === 0)).toBe(true);
    });
});
