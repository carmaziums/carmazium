import {
    WebSocketGateway,
    WebSocketServer,
    SubscribeMessage,
    OnGatewayInit,
    OnGatewayConnection,
    OnGatewayDisconnect,
    ConnectedSocket,
    MessageBody,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger, UsePipes, ValidationPipe } from '@nestjs/common';
import { chatWorkspace, inChatWorkspace } from './chat-socket-workspace';
import { ChatService } from './chat.service';
import { AuthService } from '../auth/auth.service';
import { WsMessageDto, WsTypingDto, WsRoomIdDto } from './dto';
import { WS_CORS } from '../core/allowed-origins';
import { ChatRateLimitService } from './chat-rate-limit.service';

/**
 * WebSocket Gateway for real-time chat functionality.
 * Handles socket connections, message delivery, and typing indicators.
 *
 * Authentication: Clients must establish an HTTP session first (via /auth/login),
 * then connect to this gateway. The session cookie is sent with the WebSocket
 * handshake and the userId is extracted from client.request.session.
 */
@WebSocketGateway({
    cors: WS_CORS,
    namespace: '/chat',
})
export class ChatGateway
    implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
    @WebSocketServer()
    server: Server;

    private readonly logger = new Logger(ChatGateway.name);
    /** Local cache retained only for diagnostic helpers; authoritative realtime
     * membership/presence is represented by Socket.IO user rooms so the Redis
     * adapter can coordinate it across backend instances. */
    private connectedUsers: Map<string, string[]> = new Map();
    private static readonly MAX_SOCKETS_PER_USER = 5;

    private userRoom(userId: string): string {
        return `user:${userId}`;
    }

    private async userSockets(userId: string): Promise<any[]> {
        return this.server?.in(this.userRoom(userId)).fetchSockets() ?? [];
    }

    constructor(
        private readonly chatService: ChatService,
        private readonly authService: AuthService,
        private readonly chatRateLimit: ChatRateLimitService,
    ) { }

    afterInit(server: Server): void {
        this.logger.log('Chat WebSocket Gateway initialized');
    }

    /**
     * Handle new WebSocket connection.
     * Authenticates user via session cookie OR Bearer token (Supabase JWT).
     */
    async handleConnection(client: Socket): Promise<void> {
        try {
            // 1. Try session cookie first
            const req = client.request as any;
            const token = client.handshake.auth?.token || client.handshake.query?.token;
            // An explicit bearer identity must not be replaced by a different browser cookie.
            const verified = token ? await this.authService.verifySupabaseToken(token) : null;
            const userId = token ? verified?.id : req?.session?.userId;

            if (!userId) {
                this.logger.warn(
                    `Connection rejected: No session or valid token - ${client.id}`,
                );
                client.emit('error', {
                    code: 'AUTH_REQUIRED',
                    message: 'Please log in before connecting to chat',
                });
                client.disconnect();
                return;
            }

            // Store user data on socket for later use. A per-user Socket.IO
            // room is the cross-instance presence primitive used by the Redis
            // adapter.
            client.data.userId = userId;
            client.data.workspace = chatWorkspace(client.handshake.auth?.workspace);
            client.emit('workspace:ready', { version: 1, userId, workspace: client.data.workspace ?? null });
            client.data.connectedAt = Date.now();

            const existingSockets = await this.userSockets(userId);
            const wasOffline = existingSockets.length === 0;

            // Enforce the socket limit across all backend instances, not just
            // the process that accepted this connection.
            const oldestFirst = [...existingSockets].sort(
                (a: any, b: any) =>
                    Number(a.data?.connectedAt || 0) - Number(b.data?.connectedAt || 0),
            );
            while (oldestFirst.length >= ChatGateway.MAX_SOCKETS_PER_USER) {
                const oldest = oldestFirst.shift();
                oldest?.emit('error', {
                    code: 'CONNECTION_LIMIT',
                    message: 'Too many connections; reconnecting.',
                });
                oldest?.disconnect(true);
            }

            await client.join(this.userRoom(userId));

            // Keep a small local cache for diagnostic helpers only.
            const socketIds = this.connectedUsers.get(userId) ?? [];
            socketIds.push(client.id);
            this.connectedUsers.set(userId, socketIds);

            // Auto-join user's existing chat rooms
            const candidates = await inChatWorkspace(client, () => this.chatService.getUserRoomIds(userId));
            const roomIds: string[] = [];
            const partnerIds = new Set<string>();
            for (const roomId of candidates) {
                try {
                    const room = await inChatWorkspace(client, () => this.chatService.getRoom(roomId, userId));
                    if (room.chatBlocked) continue;
                    await client.join(`room:${roomId}`);
                    roomIds.push(roomId);
                    if (room.otherUser?.id) partnerIds.add(room.otherUser.id);
                } catch { /* Removed membership or workspace: do not subscribe. */ }
            }

            // First socket for this user this session — tell everyone who
            // shares a room with them that they're actually reachable now.
            if (wasOffline) {
                for (const roomId of roomIds) {
                    await this.emitToRoom(roomId, 'presence:update', { userId, online: true }, client.id);
                }
            }

            // The above only covers *future* presence changes — this client
            // also needs to know who's already online right now, otherwise
            // every conversation partner reads as offline until their next
            // connect/disconnect.
            const onlineChecks = await Promise.all(
                [...partnerIds].map(async (partnerId) => ({
                    partnerId,
                    online: (await this.userSockets(partnerId)).length > 0,
                })),
            );
            const onlineUserIds = onlineChecks
                .filter((entry) => entry.online)
                .map((entry) => entry.partnerId);
            client.emit('presence:snapshot', { onlineUserIds });

            this.logger.log(
                `User ${userId} connected with ${roomIds.length} rooms - Socket: ${client.id}`,
            );
        } catch (error) {
            this.logger.error(
                `Connection error: ${error.message}`,
                error.stack,
            );
            client.emit('error', {
                code: 'CONNECTION_ERROR',
                message: 'Authentication failed',
            });
            client.disconnect();
        }
    }

    /**
     * Handle WebSocket disconnection.
     */
    async handleDisconnect(client: Socket): Promise<void> {
        const userId = client.data.userId;
        if (userId) {
            const socketIds = this.connectedUsers.get(userId);
            if (socketIds) {
                const idx = socketIds.indexOf(client.id);
                if (idx !== -1) socketIds.splice(idx, 1);
                if (socketIds.length === 0) {
                    this.connectedUsers.delete(userId);
                }
            }

            // Socket.IO removes the disconnecting client from its rooms before
            // this lifecycle hook completes. Query the distributed user room so
            // another socket on another Fly instance keeps presence online.
            const wentOffline = (await this.userSockets(userId)).length === 0;

            // Last socket for this user gone — tell their conversation
            // partners so the "Online" indicator doesn't lie after they've
            // actually left.
            if (wentOffline) {
                const roomIds = await inChatWorkspace(client, () => this.chatService.getUserRoomIds(userId)).catch(() => []);
                for (const roomId of roomIds) {
                    await this.emitToRoom(roomId, 'presence:update', { userId, online: false });
                }
            }

            this.logger.log(
                `User ${userId} disconnected - Socket: ${client.id}`,
            );
        }
    }

    /**
     * Handle sending a message.
     */
    @SubscribeMessage('message:send')
    @UsePipes(new ValidationPipe({ transform: true }))
    async handleMessage(
        @ConnectedSocket() client: Socket,
        @MessageBody() data: WsMessageDto,
    ): Promise<
        | { ok: true; message: any; duplicate: boolean }
        | { ok: false; error: { code: string; message: string } }
    > {
        const userId = client.data.userId;
        if (!userId) {
            return {
                ok: false,
                error: {
                    code: 'AUTH_REQUIRED',
                    message: 'Please log in before sending messages.',
                },
            };
        }

        try {
            await this.chatRateLimit.consumeMessage(userId);
            const { message, created, automaticReply } = await inChatWorkspace(client, () => this.chatService.sendMessage(
                data.roomId,
                userId,
                {
                    content: data.content,
                    clientMessageId: data.clientMessageId,
                },
            ));

            if (created) {
                await this.broadcastMessage(data.roomId, message);
            }
            if (automaticReply) {
                await this.broadcastMessage(data.roomId, automaticReply);
            }

            // Returning a value from a Socket.IO gateway handler is delivered
            // to the client's acknowledgement callback.
            return {
                ok: true,
                message,
                duplicate: !created,
            };
        } catch (error) {
            return {
                ok: false,
                error: {
                    code: error?.code || error?.name || 'SEND_FAILED',
                    message: error?.message || 'Message could not be sent.',
                },
            };
        }
    }

    /**
     * Handle joining a specific room.
     */
    @SubscribeMessage('room:join')
    @UsePipes(new ValidationPipe({ transform: true }))
    async handleJoinRoom(
        @ConnectedSocket() client: Socket,
        @MessageBody() data: WsRoomIdDto,
    ): Promise<void> {
        const userId = client.data.userId;
        if (!userId) return;

        try {
            // Verify user is a member of the room
            await inChatWorkspace(client, () => this.chatService.getRoom(data.roomId, userId));
            await client.join(`room:${data.roomId}`);
            client.emit('room:joined', { roomId: data.roomId });
        } catch (error) {
            client.emit('error', { message: error.message });
        }
    }

    /**
     * Handle marking messages as read.
     */
    @SubscribeMessage('message:read')
    @UsePipes(new ValidationPipe({ transform: true }))
    async handleMarkRead(
        @ConnectedSocket() client: Socket,
        @MessageBody() data: WsRoomIdDto,
    ): Promise<void> {
        const userId = client.data.userId;
        if (!userId) return;

        try {
            const { count, serviceReaderSide } = await inChatWorkspace(client, () => this.chatService.markRoomRead(
                data.roomId,
                userId,
            ));

            // Notify the other room members that messages were read.
            await this.broadcastReadReceipt(data.roomId, userId, count, serviceReaderSide);
        } catch (error) {
            client.emit('error', { message: error.message });
        }
    }

    /**
     * Handle typing start indicator.
     */
    @SubscribeMessage('typing:start')
    @UsePipes(new ValidationPipe({ transform: true }))
    async handleTypingStart(
        @ConnectedSocket() client: Socket,
        @MessageBody() data: WsTypingDto,
    ): Promise<void> {
        const userId = client.data.userId;
        if (!userId) return;

        try {
            await this.chatRateLimit.consumeTyping(userId);
            const room = await inChatWorkspace(client, () => this.chatService.assertCanMessageRoom(data.roomId, userId));
            await this.emitToRoom(data.roomId, 'user:typing', {
                roomId: data.roomId,
                userId,
                isTyping: true,
                ...(room.serviceViewerSide ? { serviceSide: room.serviceViewerSide } : {}),
            }, client.id);
        } catch (error) {
            client.emit('error', { message: error.message });
        }
    }

    /**
     * Handle typing stop indicator.
     */
    @SubscribeMessage('typing:stop')
    @UsePipes(new ValidationPipe({ transform: true }))
    async handleTypingStop(
        @ConnectedSocket() client: Socket,
        @MessageBody() data: WsTypingDto,
    ): Promise<void> {
        const userId = client.data.userId;
        if (!userId) return;

        try {
            await this.chatRateLimit.consumeTyping(userId);
            const room = await inChatWorkspace(client, () => this.chatService.assertCanMessageRoom(data.roomId, userId));
            await this.emitToRoom(data.roomId, 'user:typing', {
                roomId: data.roomId,
                userId,
                isTyping: false,
                ...(room.serviceViewerSide ? { serviceSide: room.serviceViewerSide } : {}),
            }, client.id);
        } catch (error) {
            client.emit('error', { message: error.message });
        }
    }

    /** Recheck each recipient, including sockets on other backend instances.
     * A previously joined room is never continuing authority to receive data. */
    private async emitToRoom(roomId: string, event: string, payload: unknown, exceptSocketId?: string) {
        try {
            const sockets = await this.server?.in(`room:${roomId}`).fetchSockets() ?? [];
            await Promise.all(sockets.map(async socket => {
                if (socket.id === exceptSocketId) return;
                try {
                    const room = await inChatWorkspace(socket, () => this.chatService.getRoom(roomId, socket.data.userId));
                    if (room.chatBlocked) { await socket.leave(`room:${roomId}`); return; }
                    socket.emit(event, payload);
                } catch { await socket.leave(`room:${roomId}`); }
            }));
        } catch { this.logger.warn('Chat realtime delivery unavailable; authenticated history remains available.'); }
    }

    async broadcastMessage(roomId: string, message: any): Promise<void> {
        await this.emitToRoom(roomId, 'message:new', message);
    }

    async broadcastReadReceipt(roomId: string, readBy: string, count: number, serviceReaderSide?: 'customer' | 'provider'): Promise<void> {
        await this.emitToRoom(roomId, 'messages:read', { roomId, readBy, count, ...(serviceReaderSide ? { serviceReaderSide } : {}) });
    }

    /** Subscribe connected colleagues when a paid service room is opened or recovered.
     * Adapter-backed user rooms include sockets on every backend instance. */
    async subscribeServiceRoom(roomId: string): Promise<void> {
        if (!this.server) return;
        try {
            const candidates = await this.chatService.getServiceRoomSubscriberCandidates(roomId);
            const results = await Promise.allSettled(candidates.map(async userId => {
                const sockets = await this.userSockets(userId);
                const subscriptions = await Promise.allSettled(sockets.map(async socket => {
                    if (socket.data.userId !== userId) return;
                    try {
                        const room = await inChatWorkspace(socket, () => this.chatService.getRoom(roomId, userId));
                        if (room.chatBlocked) { await socket.leave(`room:${roomId}`); return; }
                        await socket.join(`room:${roomId}`);
                        // Adapter joins are asynchronous. Recheck authority and hydrate
                        // for this recipient before disclosing the new room.
                        const current = await inChatWorkspace(socket, () => this.chatService.getRoom(roomId, userId));
                        if (current.chatBlocked) { await socket.leave(`room:${roomId}`); return; }
                        socket.emit('room:updated', current);
                    } catch { await socket.leave(`room:${roomId}`); }
                }));
                if (subscriptions.some(result => result.status === 'rejected')) {
                    this.logger.warn('Some chat realtime subscriptions are unavailable.');
                }
            }));
            if (results.some(result => result.status === 'rejected')) {
                this.logger.warn('Some chat realtime subscriptions are unavailable.');
            }
        } catch { this.logger.warn('Chat realtime subscription unavailable; authenticated history remains available.'); }
    }

    async joinRoomForUser(userId: string, roomId: string): Promise<void> {
        try {
            for (const socket of await this.userSockets(userId)) {
                try {
                    const room = await inChatWorkspace(socket, () => this.chatService.getRoom(roomId, userId));
                    if (!room.chatBlocked) await socket.join(`room:${roomId}`);
                } catch { await socket.leave(`room:${roomId}`); }
            }
        } catch { this.logger.warn('Chat realtime subscription unavailable.'); }
    }

    leaveRoomForUser(userId: string, roomId: string): void {
        this.server?.in(this.userRoom(userId)).socketsLeave(`room:${roomId}`);
    }

    async emitRoomUpdatedToUser(userId: string, room: any): Promise<void> {
        try {
            for (const socket of await this.userSockets(userId)) {
                try {
                    // Rehydrate for this recipient; never reuse another workspace's view.
                    const current = await inChatWorkspace(socket, () => this.chatService.getRoom(room.id, userId));
                    socket.emit('room:updated', current);
                } catch { await socket.leave(`room:${room.id}`); }
            }
        } catch { this.logger.warn('Chat realtime room update unavailable.'); }
    }

    /**
     * Check if a user is online.
     */
    isUserOnline(userId: string): boolean {
        return this.connectedUsers.has(userId) && (this.connectedUsers.get(userId)?.length ?? 0) > 0;
    }

    /**
     * Get online user IDs.
     */
    getOnlineUsers(): string[] {
        return Array.from(this.connectedUsers.keys()).filter(
            (uid) => (this.connectedUsers.get(uid)?.length ?? 0) > 0,
        );
    }
}
