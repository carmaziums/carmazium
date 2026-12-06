import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { Server as SocketIoServer } from 'socket.io';
import { ChatGateway } from './chat.gateway';
import { PrismaService } from '../prisma/prisma.service';
import { dealerWorkspaceRequests } from '../dealers/dealer-workspace-context';
import { ServiceCustomerPermissionsService } from '../services/service-customer-permissions.service';
import { TradeTeamService } from '../services/trade-team.service';
import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;

integration('Customer staff chat: real PostgreSQL grants, messages and immutable history', () => {
    let db: PrismaService, chat: ChatService, permissions: ServiceCustomerPermissionsService;
    let owner: any, staff: any, peer: any, outsider: any, business: any, member: any, provider: any, job: any, room: any;
    let enabled = true, revision = 0;
    let offering: any;
    const notify = { create: jest.fn().mockResolvedValue({}) };
    const gateway = { sendNotification: jest.fn() };
    const safety = { assertAllowedText: jest.fn() };
    const attachments = { hydrateMessages: jest.fn(), hydrateMessage: jest.fn(), validateMetadata: jest.fn(),
        assertPathOwnership: jest.fn(), assertUploaded: jest.fn(), createUploadTicket: jest.fn() };
    const config = { get: (key: string) => key === 'TRADEXCHANGE_STAFF_PURCHASES_ENABLED' ? String(enabled) : 'true' };
    const scope = <T>(userId: string, workspace: string | undefined, fn: () => T): T =>
        dealerWorkspaceRequests.run({ user: { id: userId }, headers: workspace ? { 'x-carmazium-workspace': workspace } : {} }, fn);
    const work = <T>(fn: () => T): T => scope(staff.id, 'dealer:' + business.id, fn);
    const grant = async (canBook = true) => {
        const result = await scope(owner.id, 'dealer:' + business.id, () =>
            permissions.update(owner.id, member.id, { canBook, canPay: false, expectedRevision: revision }));
        revision = result.revision;
    };
    const send = (content = 'Synthetic customer note', clientMessageId = randomUUID()) =>
        work(() => chat.sendMessage(room.id, staff.id, { content, clientMessageId }));
    const audits = () => db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM service_customer_action_events WHERE "staffId" = ${member.id} ORDER BY "createdAt", id`);
    beforeAll(async () => {
        const url = new URL(process.env.DATABASE_URL || '');
        if (url.hostname !== '127.0.0.1' || url.port !== '5432' || ![
            '/carmazium_damage_qa', '/carmazium_damage_qa_chat_subscription_20261205',
        ].includes(url.pathname)) throw Error('Disposable CI database only');
        db = new PrismaService();
        for (const [table, migration] of [
            ['service_customer_permissions', '20261204210000_service_customer_permissions'],
            ['service_customer_action_events', '20261204215000_service_customer_action_events'],
        ]) {
            const [row] = await db.$queryRaw<any[]>(Prisma.sql`SELECT to_regclass(${'public.' + table})::text AS name`);
            if (!row.name) for (const sql of readFileSync(resolve(__dirname, '../../prisma/migrations', migration, 'migration.sql'), 'utf8').split('-- statement-break'))
                await db.$executeRawUnsafe(sql);
        }
        const [index] = await db.$queryRaw<any[]>(Prisma.sql`SELECT to_regclass('public.service_customer_chat_message_idx')::text AS name`);
        if (!index.name) for (const sql of readFileSync(resolve(__dirname, '../../prisma/migrations/20261205010000_service_customer_chat_actions/migration.sql'), 'utf8').split('-- statement-break'))
            await db.$executeRawUnsafe(sql);
        permissions = new ServiceCustomerPermissionsService(db, config as any);
        chat = new ChatService(db, notify as any, gateway as any, attachments as any,
            new TradeTeamService(db, notify as any), {} as any, safety as any, undefined, config as any);
    });
    beforeEach(async () => {
        enabled = true; revision = 0; jest.clearAllMocks();
        safety.assertAllowedText.mockReset().mockResolvedValue(undefined);
        attachments.hydrateMessages.mockReset().mockImplementation(async messages => messages);
        attachments.hydrateMessage.mockReset().mockImplementation(async message => message);
        attachments.assertUploaded.mockReset().mockResolvedValue(undefined);
        const users: any[] = [];
        for (const [name, role] of [['owner', 'DEALER'], ['staff', 'BUYER'], ['provider', 'DEALER'], ['outsider', 'BUYER']] as const)
            users.push(await db.user.create({ data: { email: 'chat-grant-' + name + '-' + randomUUID() + '@invalid.example',
                passwordHash: 'SYNTHETIC', role, isEmailVerified: true } }));
        [owner, staff, peer, outsider] = users;
        business = await db.dealerProfile.create({ data: { userId: owner.id, companyName: 'Synthetic customer business', vatNumber: randomUUID() } });
        member = await db.dealerStaff.create({ data: { userId: staff.id, dealerProfileId: business.id, role: 'ADMIN' } });
        provider = await db.contractorProfile.create({ data: { userId: peer.id, businessName: 'Synthetic provider', serviceTypes: ['DELIVERY'], certifications: [] } });
        const capability = await db.contractorCapability.create({ data: { contractorId: provider.id, serviceType: 'DELIVERY', status: 'APPROVED', verificationStatus: 'VERIFIED' } });
        offering = await db.serviceOfferingRevision.create({ data: { capabilityId: capability.id, category: 'delivery', revision: 1, configuration: {}, createdById: peer.id } });
        job = await db.serviceJob.create({ data: { customerId: owner.id, contractorId: provider.id, serviceType: 'DELIVERY',
            status: 'ACCEPTED', title: 'Synthetic chat only', expiresAt: new Date(Date.now() + 86400000) } });
        await db.servicePayment.create({ data: { jobId: job.id, customerId: owner.id, contractorId: provider.id,
            status: 'PAID', grossPence: 10000, platformFeeRate: '0.09', platformFeePence: 900, contractorPence: 9100 } });
        await bindWorkspace(job.id, 'dealer:' + business.id);
        room = await chat.findOrCreateServiceJobRoom(job.id, owner.id);
    });

    async function bindWorkspace(jobId: string, workspace: string) {
        const quote = await db.marketplaceQuotationSnapshot.create({ data: { customerId: owner.id, revisionId: offering.id,
            snapshot: {}, details: { purchaseWorkspace: workspace }, expiresAt: new Date(Date.now() + 60000) } });
        const hold = await db.marketplaceCapacityHold.create({ data: { quotationId: quote.id, serviceDate: new Date(),
            startMinute: 600, endMinute: 660, capacityLimit: 1, expiresAt: new Date(Date.now() + 60000) } });
        await db.marketplaceBooking.create({ data: { jobId, holdId: hold.id, mode: 'INSTANT' } });
    }
    it.each(['personal', 'legacy'])('keeps the owner %s transcript private after a business grant', async kind => {
        const privateJob = await db.serviceJob.create({ data: { customerId: owner.id, contractorId: provider.id, serviceType: 'DELIVERY',
            status: 'ACCEPTED', title: 'Owner private history', expiresAt: new Date(Date.now()+86400000) } });
        await db.servicePayment.create({ data: { jobId: privateJob.id, customerId: owner.id, contractorId: provider.id,
            status: 'PAID', grossPence: 10000, platformFeeRate: '0.09', platformFeePence: 900, contractorPence: 9100 } });
        if (kind === 'personal') await bindWorkspace(privateJob.id, 'personal');
        const privateRoom = await chat.findOrCreateServiceJobRoom(privateJob.id, owner.id);
        const message = await chat.sendMessage(privateRoom.id, owner.id, { content: 'Private history', clientMessageId: randomUUID() });
        await grant();
        await expect(work(() => chat.getRoom(privateRoom.id, staff.id))).rejects.toBeInstanceOf(ForbiddenException);
        await expect(work(() => chat.getRoomMessages(privateRoom.id, staff.id))).rejects.toBeInstanceOf(ForbiddenException);
        await expect(work(() => chat.sendMessage(privateRoom.id, staff.id, { content:'Denied' }))).rejects.toBeInstanceOf(ForbiddenException);
        await expect(work(() => chat.markRoomRead(privateRoom.id, staff.id))).rejects.toBeInstanceOf(ForbiddenException);
        expect(await work(() => chat.getUserRoomIds(staff.id))).toEqual([room.id]);
        expect((await work(() => chat.getUserRooms(staff.id))).map(r=>r.id)).toEqual([room.id]);
        expect((await chat.getRoomMessages(privateRoom.id, owner.id)).data).toEqual([expect.objectContaining({id:message.message.id,senderId:owner.id,content:'Private history',isRead:false})]);
    });

    afterAll(async () => { await db?.$disconnect(); });

    it('requires an owner grant despite the staff ADMIN role; personal and other business scopes remain isolated', async () => {
        await expect(work(() => chat.getRoom(room.id, staff.id))).rejects.toBeInstanceOf(ForbiddenException);
        await grant();
        await expect(scope(staff.id, 'personal', () => chat.getRoom(room.id, staff.id))).rejects.toBeInstanceOf(ForbiddenException);
        await expect(scope(staff.id, 'dealer:unrelated', () => chat.getRoom(room.id, staff.id))).rejects.toBeInstanceOf(ForbiddenException);
        await expect(chat.getRoom(room.id, outsider.id)).rejects.toBeInstanceOf(ForbiddenException);
        expect((await work(() => chat.getRoom(room.id, staff.id))).serviceViewerSide).toBe('customer');
        expect((await db.user.findUniqueOrThrow({ where: { id: staff.id } })).role).toBe('BUYER');
    });
    it('keeps runtime default-off even after the owner records BOOK permission', async () => {
        await grant(); enabled = false;
        await expect(work(() => chat.findOrCreateServiceJobRoom(job.id, staff.id))).rejects.toBeInstanceOf(ForbiddenException);
        await expect(send()).rejects.toBeInstanceOf(ForbiddenException);
        expect(await work(() => chat.getUserRoomIds(staff.id))).not.toContain(room.id);
        expect((await chat.getRoom(room.id, owner.id)).id).toBe(room.id);
    });
    it('reuses one canonical conversation, retains the actual staff author and audits the owner/grant revision', async () => {
        await grant();
        const opened = await work(() => chat.findOrCreateServiceJobRoom(job.id, staff.id));
        expect(opened).toMatchObject({ id: room.id, initiatorId: owner.id, participantId: peer.id, otherUser: { id: peer.id }, serviceViewerSide: 'customer' });
        const result = await send();
        expect(result.message).toMatchObject({ senderId: staff.id, sender: { id: staff.id }, serviceSide: 'customer' });
        expect(await db.chatRoom.count({ where: { serviceJobId: job.id } })).toBe(1);
        expect(await audits()).toEqual(expect.arrayContaining([expect.objectContaining({ action: 'CUSTOMER_CHAT_MESSAGE_SENT',
            actorUserId: staff.id, businessOwnerUserId: owner.id, grantRevision: 1, resourceId: result.message.id })]));
        expect(notify.create).toHaveBeenCalledWith(expect.objectContaining({ userId: peer.id }));
        expect(notify.create).not.toHaveBeenCalledWith(expect.objectContaining({ userId: owner.id }));
    });
    it('shares employer room listings and presence only in the granted work account', async () => {
        await grant();
        expect(await work(() => chat.getUserRoomIds(staff.id))).toContain(room.id);
        expect(await work(() => chat.getUserPresencePartnerIds(staff.id))).toEqual([peer.id]);
        const views = await work(() => chat.getUserRooms(staff.id));
        expect(views).toEqual([expect.objectContaining({ id: room.id, serviceViewerSide: 'customer', otherUser: { ...views[0].otherUser, id: peer.id } })]);
        await grant(false);
        expect(await work(() => chat.getUserRoomIds(staff.id))).not.toContain(room.id);
        expect(await work(() => chat.getUserPresencePartnerIds(staff.id))).toEqual([]);
        expect(await work(() => chat.getUserRooms(staff.id))).toEqual([]);
    });
    it('counts unread by business side and never treats a teammate opening chat as the provider reading it', async () => {
        await grant(); const first = await send();
        const second = await chat.sendMessage(room.id, owner.id, { content: 'Owner note', clientMessageId: randomUUID() });
        const reply = await chat.sendMessage(room.id, peer.id, { content: 'Provider note', clientMessageId: randomUUID() });
        expect((await work(() => chat.getUserRooms(staff.id)))[0].unreadCount).toBe(1);
        expect((await chat.getUserRooms(peer.id))[0].unreadCount).toBe(2);
        expect(await work(() => chat.markRoomRead(room.id, staff.id))).toEqual({ count: 1, serviceReaderSide: 'customer' });
        const rows = await db.message.findMany({ where: { chatRoomId: room.id } });
        expect(rows.find(m => m.id === first.message.id)?.isRead).toBe(false);
        expect(rows.find(m => m.id === second.message.id)?.isRead).toBe(false);
        expect(rows.find(m => m.id === reply.message.id)?.isRead).toBe(true);
        expect(await chat.markRoomRead(room.id, peer.id)).toEqual({ count: 2, serviceReaderSide: 'provider' });
        expect((await work(() => chat.getUserRooms(staff.id)))[0].unreadCount).toBe(0);
    });
    it('retains historical sides and receipts after membership removal and runtime disabling', async () => {
        await grant(); const result = await send();
        await db.dealerStaff.update({ where: { id: member.id }, data: { isActive: false } }); enabled = false;
        await expect(work(() => chat.getRoomMessages(room.id, staff.id))).rejects.toBeInstanceOf(ForbiddenException);
        const history = await chat.getRoomMessages(room.id, peer.id);
        expect(history.data).toEqual([expect.objectContaining({ id: result.message.id, senderId: staff.id, serviceSide: 'customer' })]);
        expect(await chat.markRoomRead(room.id, peer.id)).toEqual({ count: 1, serviceReaderSide: 'provider' });
        await expect(db.$executeRaw(Prisma.sql`DELETE FROM service_customer_action_events WHERE "staffId" = ${member.id}`)).rejects.toThrow('append-only');
    });
    it('does not duplicate messages or audit events on an idempotent retry, and rejects retry after revocation', async () => {
        await grant(); const id = randomUUID();
        const first = await send('Same text', id), second = await send('Same text', id);
        expect(second).toMatchObject({ created: false, message: { id: first.message.id, serviceSide: 'customer' } });
        expect((await audits()).filter(a => a.action === 'CUSTOMER_CHAT_MESSAGE_SENT')).toHaveLength(1);
        await grant(false);
        await expect(send('Same text', id)).rejects.toBeInstanceOf(ForbiddenException);
    });
    it('rechecks owner permission after content validation and before persisting a send', async () => {
        await grant(); safety.assertAllowedText.mockImplementationOnce(async () => { await grant(false); });
        await expect(send()).rejects.toBeInstanceOf(ForbiddenException);
        expect(await db.message.count({ where: { chatRoomId: room.id } })).toBe(0);
        expect((await audits()).filter(a => a.action === 'CUSTOMER_CHAT_MESSAGE_SENT')).toHaveLength(0);
    });
    it('rejects grant revocation while attachment read URLs are being prepared', async () => {
        await grant(); await send();
        attachments.hydrateMessages.mockImplementationOnce(async messages => { await grant(false); return messages; });
        await expect(work(() => chat.getRoomMessages(room.id, staff.id))).rejects.toBeInstanceOf(ForbiddenException);
    });
    it('rejects an upload ticket when authority changes during storage signing', async () => {
        await grant();
        attachments.createUploadTicket.mockImplementationOnce(async () => { await grant(false); return { token: 'synthetic-only' }; });
        const controller = new ChatController(chat, {} as any, { consumeAttachmentTicket: async () => {} } as any, attachments as any);
        await expect(work(() => controller.createAttachmentUpload({ id: staff.id }, room.id,
            { name: 'synthetic.jpg', mime: 'image/jpeg', size: 100 }))).rejects.toBeInstanceOf(ForbiddenException);
    });
    it('checks attachment ownership against the actual author and rechecks permission after upload validation', async () => {
        await grant(); const path = room.id + '/' + staff.id + '/synthetic.jpg';
        attachments.assertUploaded.mockImplementationOnce(async () => { await grant(false); });
        await expect(work(() => chat.sendAttachmentMessage(room.id, staff.id,
            { path, name: 'synthetic.jpg', mime: 'image/jpeg', size: 100, clientMessageId: randomUUID() }))).rejects.toBeInstanceOf(ForbiddenException);
        expect(attachments.assertPathOwnership).toHaveBeenCalledWith(path, room.id, staff.id);
        expect(await db.message.count({ where: { chatRoomId: room.id } })).toBe(0);
    });
    it('persists customer attachment attribution and retries without creating a second audit event', async () => {
        await grant(); const dto = { path: room.id + '/' + staff.id + '/synthetic.jpg',
            name: 'synthetic.jpg', mime: 'image/jpeg', size: 100, caption: 'Synthetic', clientMessageId: randomUUID() };
        const one = await work(() => chat.sendAttachmentMessage(room.id, staff.id, dto));
        const two = await work(() => chat.sendAttachmentMessage(room.id, staff.id, dto));
        expect(one.message).toMatchObject({ senderId: staff.id, serviceSide: 'customer', attachmentPath: dto.path });
        expect(two).toMatchObject({ created: false, message: { id: one.message.id, serviceSide: 'customer' } });
        expect((await audits()).filter(a => a.action === 'CUSTOMER_CHAT_MESSAGE_SENT')).toHaveLength(1);
    });
    it('serializes revocation against a send waiting for the membership lock', async () => {
        await grant();
        let release!: () => void, locked!: () => void;
        const lockReady = new Promise<void>(resolve => { locked = resolve; });
        const lockRelease = new Promise<void>(resolve => { release = resolve; });
        const revoking = db.$transaction(async tx => {
            await tx.$queryRaw(Prisma.sql`SELECT id FROM dealer_staff WHERE id = ${member.id} FOR UPDATE`);
            await tx.dealerStaff.update({ where: { id: member.id }, data: { isActive: false } });
            locked(); await lockRelease;
        }, { timeout: 15000 });
        await lockReady;
        const sending = send(); const rejection = expect(sending).rejects.toBeInstanceOf(ForbiddenException);
        try {
            // Observe PostgreSQL itself waiting on the membership lock, rather than
            // releasing at a JavaScript preflight point before the transaction begins.
            let waiting = false;
            for (let attempt = 0; attempt < 200 && !waiting; attempt++) {
                const rows = await db.$queryRaw<any[]>(Prisma.sql`SELECT pid FROM pg_stat_activity
                    WHERE datname = current_database() AND pid <> pg_backend_pid()
                      AND wait_event_type = 'Lock' AND query LIKE '%FROM dealer_staff%' AND query LIKE '%FOR UPDATE%'`);
                waiting = rows.length > 0;
                if (!waiting) await new Promise(resolve => setTimeout(resolve, 10));
            }
            expect(waiting).toBe(true);
        } finally { release(); await revoking; await rejection; }
        expect(await db.message.count({ where: { chatRoomId: room.id } })).toBe(0);
    });
    it('retains customer historical access when a contractor assignment is cleared, but disables sends', async () => {
        await grant(); await send();
        await db.serviceJob.update({ where: { id: job.id }, data: { contractorId: null } });
        expect((await work(() => chat.getRoomMessages(room.id, staff.id))).data).toHaveLength(1);
        await expect(send()).rejects.toBeInstanceOf(ForbiddenException);
    });
    it('does not leak an existing transcript to a replacement provider or rewrite its participants', async () => {
        await grant(); await send();
        const replacement = await db.contractorProfile.create({ data: { userId: outsider.id, serviceTypes: ['DELIVERY'], certifications: [] } });
        await db.serviceJob.update({ where: { id: job.id }, data: { contractorId: replacement.id } });
        await expect(chat.getRoomMessages(room.id, outsider.id)).rejects.toBeInstanceOf(ForbiddenException);
        await expect(work(() => chat.findOrCreateServiceJobRoom(job.id, staff.id))).rejects.toBeInstanceOf(ForbiddenException);
        expect(await work(() => chat.getUserRoomIds(staff.id))).not.toContain(room.id);
        expect(await db.chatRoom.findUnique({ where: { id: room.id } })).toMatchObject({ initiatorId: owner.id, participantId: peer.id });
        expect(await db.chatRoom.count({ where: { serviceJobId: job.id } })).toBe(1);
    });
    it('subscribes already-connected authorized business sockets to new rooms and first messages over real Socket.IO', async () => {
        // Network transport, gateway and database authorization are real. Token
        // verification and non-chat collaborators remain synthetic in this suite.
        const { io: createClient } = require('socket.io-client');
        await grant();
        await db.user.update({ where: { id: outsider.id }, data: { role: 'DEALER' } });
        const sibling = await db.dealerProfile.create({ data: {
            userId: outsider.id, companyName: 'Synthetic sibling employer', vatNumber: randomUUID(),
        } });
        await db.dealerStaff.create({ data: { userId: staff.id, dealerProfileId: sibling.id, role: 'ADMIN' } });
        const revoked = await db.user.create({ data: { email: 'chat-revoked-' + randomUUID() + '@invalid.example',
            passwordHash: 'SYNTHETIC', role: 'BUYER', isEmailVerified: true } });
        const revokedMember = await db.dealerStaff.create({ data: { userId: revoked.id,
            dealerProfileId: business.id, role: 'ADMIN' } });
        await scope(owner.id, 'dealer:' + business.id, () => permissions.update(owner.id, revokedMember.id,
            { canBook: true, canPay: false, expectedRevision: 0 }));

        const httpServer = createServer();
        const transport = new SocketIoServer(httpServer);
        const namespace = transport.of('/chat');
        const identities = new Map<string, string>();
        const realtime = new ChatGateway(chat, { verifySupabaseToken: async (token: string) => {
            const id = identities.get(token);
            return id ? { id } : null;
        } } as any, { consumeMessage: async () => {}, consumeRoomCreate: async () => {} } as any);
        realtime.server = namespace as any;
        namespace.on('connection', socket => {
            socket.on('message:send', async (data, acknowledge) => acknowledge(await realtime.handleMessage(socket, data)));
            void realtime.handleConnection(socket);
        });
        const clients: any[] = [];
        const connect = async (userId: string, workspace?: string) => {
            const token = randomUUID();
            identities.set(token, userId);
            const port = (httpServer.address() as AddressInfo).port;
            const socket = createClient('http://127.0.0.1:' + port + '/chat', {
                autoConnect: false, forceNew: true, transports: ['websocket'], reconnection: false,
                auth: { token, ...(workspace ? { workspace } : {}) },
            });
            clients.push(socket);
            const events = { rooms: [] as any[], messages: [] as any[] };
            socket.on('room:updated', (value: any) => events.rooms.push(value));
            socket.on('message:new', (value: any) => events.messages.push(value));
            socket.on('test:flush', (acknowledge: () => void) => acknowledge());
            await new Promise<void>((resolveReady, reject) => {
                const timer = setTimeout(() => reject(Error('Chat connection did not become ready')), 5000);
                socket.once('presence:snapshot', () => { clearTimeout(timer); resolveReady(); });
                socket.once('connect_error', (error: Error) => { clearTimeout(timer); reject(error); });
                socket.once('error', (error: any) => { clearTimeout(timer); reject(Error(error.message)); });
                socket.connect();
            });
            return { socket, events };
        };
        const flush = () => namespace.timeout(5000).emitWithAck('test:flush');
        const controller = new ChatController(chat, realtime,
            { consumeRoomCreate: async () => {} } as any, attachments as any);
        const createPaidJob = async (workspace: string) => {
            const created = await db.serviceJob.create({ data: { customerId: owner.id, contractorId: provider.id,
                serviceType: 'DELIVERY', status: 'ACCEPTED', title: 'Synthetic live subscription',
                expiresAt: new Date(Date.now() + 86400000) } });
            await db.servicePayment.create({ data: { jobId: created.id, customerId: owner.id, contractorId: provider.id,
                status: 'PAID', grossPence: 10000, platformFeeRate: '0.09', platformFeePence: 900, contractorPence: 9100 } });
            await bindWorkspace(created.id, workspace);
            return created;
        };
        try {
            await new Promise<void>(resolveListening => httpServer.listen(0, '127.0.0.1', resolveListening));
            const businessClient = await connect(staff.id, 'dealer:' + business.id);
            const personalClient = await connect(staff.id, 'personal');
            const siblingClient = await connect(staff.id, 'dealer:' + sibling.id);
            const revokedClient = await connect(revoked.id, 'dealer:' + business.id);
            const providerClient = await connect(peer.id);
            const connectionIds = clients.map(client => client.id);
            await scope(owner.id, 'dealer:' + business.id, () => permissions.update(owner.id, revokedMember.id,
                { canBook: false, canPay: false, expectedRevision: 1 }));
            const liveJob = await createPaidJob('dealer:' + business.id);
            expect(await db.chatRoom.count({ where: { serviceJobId: liveJob.id } })).toBe(0);
            const opened: any = await scope(owner.id, 'dealer:' + business.id,
                () => controller.getServiceJobRoom(owner, liveJob.id));
            const liveRoom = opened.data.room;
            await flush();
            expect(businessClient.events.rooms).toEqual([expect.objectContaining({
                id: liveRoom.id, serviceViewerSide: 'customer', otherUser: expect.objectContaining({ id: peer.id }),
            })]);
            for (const denied of [personalClient, siblingClient, revokedClient]) expect(denied.events.rooms).toEqual([]);
            const firstDto = { roomId: liveRoom.id, content: 'First provider message', clientMessageId: randomUUID() };
            const first = await providerClient.socket.timeout(5000).emitWithAck('message:send', firstDto);
            expect(first).toMatchObject({ ok: true, duplicate: false, message: { senderId: peer.id, serviceSide: 'provider' } });
            await flush();
            expect(businessClient.events.messages).toEqual([expect.objectContaining({ id: first.message.id })]);
            for (const denied of [personalClient, siblingClient, revokedClient]) expect(denied.events.messages).toEqual([]);

            const reused: any = await work(() => controller.getServiceJobRoom(staff, liveJob.id));
            expect(reused.data.room.id).toBe(liveRoom.id);
            expect(await db.chatRoom.count({ where: { serviceJobId: liveJob.id } })).toBe(1);
            expect(await providerClient.socket.timeout(5000).emitWithAck('message:send', firstDto))
                .toMatchObject({ ok: true, duplicate: true, message: { id: first.message.id } });
            await flush();
            expect(businessClient.events.rooms.filter(value => value.id === liveRoom.id)).toHaveLength(2);
            expect(businessClient.events.messages).toHaveLength(1);
            expect(await db.message.count({ where: { chatRoomId: liveRoom.id } })).toBe(1);

            const privateJob = await createPaidJob('personal');
            const privateOpened: any = await scope(owner.id, 'personal', () => controller.getServiceJobRoom(owner, privateJob.id));
            await flush();
            expect(businessClient.events.rooms.some(value => value.id === privateOpened.data.room.id)).toBe(false);
            await grant(false);
            const second = await providerClient.socket.timeout(5000).emitWithAck('message:send', {
                roomId: liveRoom.id, content: 'After permission revocation', clientMessageId: randomUUID(),
            });
            expect(second).toMatchObject({ ok: true, duplicate: false });
            await flush();
            expect(businessClient.events.messages).toHaveLength(1);
            for (const denied of [personalClient, siblingClient, revokedClient]) {
                expect(denied.events.rooms).toEqual([]);
                expect(denied.events.messages).toEqual([]);
            }
            const remaining = await namespace.in('room:' + liveRoom.id).fetchSockets();
            expect(remaining.some(socket => socket.data.userId === staff.id || socket.data.userId === revoked.id)).toBe(false);
            expect(clients.every(client => client.connected)).toBe(true);
            expect(clients.map(client => client.id)).toEqual(connectionIds);
        } finally {
            clients.forEach(client => client.disconnect());
            await new Promise<void>(resolveClosed => transport.close(() => resolveClosed()));
        }
    }, 30000);

    it('cannot message a previously paid room after payment becomes pending', async () => {
        await grant(); await db.servicePayment.update({ where: { jobId: job.id }, data: { status: 'PENDING' } });
        expect((await work(() => chat.getRoom(room.id, staff.id))).id).toBe(room.id);
        await expect(send()).rejects.toBeInstanceOf(ForbiddenException);
        expect(await db.message.count({ where: { chatRoomId: room.id } })).toBe(0);
    });
});
