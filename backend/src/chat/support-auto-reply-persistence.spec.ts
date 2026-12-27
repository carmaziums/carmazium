import { ChatService } from './chat.service';
import { HUMAN_HANDOFF_REPLY, fixedSupportReply } from './support-automatic-responses';
import { localSupportGuidance } from './support-local-guidance';

const botId = 'e641510d-0b2c-4eb1-96c6-8874bb9e6b53';
const sourceId = '11111111-1111-4111-8111-111111111111';
describe('support reply persistence and identity', () => {
    const original = { ...process.env };
    beforeEach(() => { process.env.MAZIUM_SUPPORT_AUTO_REPLY_ENABLED = 'true'; process.env.MAZIUM_SUPPORT_BOT_USER_ID = botId; });
    afterEach(() => { process.env = { ...original }; });
    const setup = (content = 'How much does a retail listing cost?', roomChanges: any = {}) => {
        const room = { id: 'room', context: 'SUPPORT', deletedAt: null, supportClosedAt: null,
            initiatorId: 'customer', participantId: 'admin', initiator: { role: 'BUYER' }, participant: { role: 'ADMIN' },
            supportAiConsentAt: null, supportAiOptedOutAt: null, supportHumanTakeoverAt: null, ...roomChanges };
        const source = { id: sourceId, senderId: 'customer', chatRoomId: 'room', content, createdAt: new Date(), aiGenerated: false, attachmentPath: null };
        const prisma: any = {
            $queryRaw: jest.fn().mockResolvedValue([]),
            chatRoom: { findUnique: jest.fn().mockResolvedValue(room), update: jest.fn() },
            user: { findUnique: jest.fn().mockImplementation(({where}) => Promise.resolve(where.id === botId
                ? { id: botId, role: 'BUYER', deletedAt: null, lockoutUntil: new Date('9999-01-01') } : { id: 'customer', role: 'BUYER' })) },
            message: { findFirst: jest.fn().mockImplementation(({where}) => Promise.resolve(where.aiSourceMessageId || where.aiGenerated ? null : source)),
                findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0),
                create: jest.fn().mockImplementation(({data}) => Promise.resolve({ id: 'reply', ...data })) },
        };
        prisma.$transaction = jest.fn(cb => cb(prisma));
        const notifications = { create: jest.fn().mockResolvedValue({ id: 'notice' }) };
        const service = new ChatService(prisma, notifications as any, { sendNotification: jest.fn() } as any, {} as any, {} as any, {} as any, {} as any);
        return { service, prisma, source, room };
    };
    it('recovers a follow-up after the staff-only window expires without overriding opt-out or active staff', async () => {
        const now = Date.now();
        const {service,room,source,prisma} = setup('How can I add photos?', {supportHumanTakeoverAt: new Date(now - 16 * 60_000)});
        source.createdAt = new Date(now - 14 * 60_000);
        const reply = 'Open your listing and select Edit to add vehicle photos.';
        expect((await service.persistSupportAutoReply('room',sourceId,botId,reply,'AI')).created).toBe(true);
        prisma.message.create.mockClear();
        room.supportHumanTakeoverAt = new Date(now - 60_000);
        expect((await service.persistSupportAutoReply('room',sourceId,botId,reply,'AI')).created).toBe(false);
        room.supportHumanTakeoverAt = new Date(now - 16 * 60_000);
        room.supportAiOptedOutAt = new Date(now - 16 * 60_000);
        expect((await service.persistSupportAutoReply('room',sourceId,botId,reply,'AI')).created).toBe(false);
        expect(prisma.message.create).not.toHaveBeenCalled();
    });
    it('saves exactly the canonical handoff even after a customer opts out', async () => {
        const {service, prisma} = setup('I want a human agent', {supportAiOptedOutAt: new Date(), supportHumanTakeoverAt: new Date()});
        expect((await service.persistSupportAutoReply('room', sourceId, botId, HUMAN_HANDOFF_REPLY, 'FIXED')).created).toBe(true);
        const data = prisma.message.create.mock.calls[0][0].data;
        expect(data).toMatchObject({senderId: botId, aiGenerated: true, aiSourceMessageId: sourceId, content: HUMAN_HANDOFF_REPLY});
    });
    it('does not allow fixed replies to smuggle arbitrary text without consent', async () => {
        const { service, prisma } = setup();
        expect((await service.persistSupportAutoReply('room', sourceId, botId, 'I will refund you.', 'FIXED')).created).toBe(false);
        expect(prisma.message.create).not.toHaveBeenCalled();
    });
    it('allows routine model replies by default but rejects them after explicit opt-out', async () => {
        const { service, source, room } = setup();
        expect((await service.persistSupportAutoReply('room', sourceId, botId, 'Basic retail listing costs £1 until sold.', 'AI')).created).toBe(true);
        expect((await service.persistSupportAutoReply('room', sourceId, botId, 'Try updating your browser.', 'AI')).created).toBe(true);
        // A known local FAQ must stay a canonical fixed reply; ordinary
        // unmatched questions use AI, provided the customer did not opt out.
        source.content = 'Why does the upload screen close?';
        expect((await service.persistSupportAutoReply('room', sourceId, botId, 'Try updating your browser.', 'AI')).created).toBe(true);
        room.supportAiOptedOutAt = new Date();
        expect((await service.persistSupportAutoReply('room', sourceId, botId, 'Try updating your browser.', 'AI')).created).toBe(false);
    });
    it('rejects duplicate delivery, changed source, private rooms and bot impersonation', async () => {
        const {service,prisma,room,source} = setup('I want a human');
        prisma.message.findUnique.mockResolvedValue({id:'existing'});
        expect((await service.persistSupportAutoReply('room',sourceId,botId,HUMAN_HANDOFF_REPLY,'FIXED')).created).toBe(false);
        prisma.message.findUnique.mockResolvedValue(null); source.senderId='admin';
        expect((await service.persistSupportAutoReply('room',sourceId,botId,HUMAN_HANDOFF_REPLY,'FIXED')).created).toBe(false);
        source.senderId='customer'; room.context='RETAIL';
        expect((await service.persistSupportAutoReply('room',sourceId,botId,HUMAN_HANDOFF_REPLY,'FIXED')).created).toBe(false);
        room.context='SUPPORT'; prisma.user.findUnique.mockResolvedValue({id:botId,role:'ADMIN',lockoutUntil:new Date('9999-01-01')});
        expect((await service.persistSupportAutoReply('room',sourceId,botId,HUMAN_HANDOFF_REPLY,'FIXED')).created).toBe(false);
        expect(prisma.message.create).not.toHaveBeenCalled();
    });
    it('keeps handoff acknowledgement working when the generation budget is exhausted', async () => {
        const {service,prisma} = setup('Please connect me with a person', {supportAiOptedOutAt: new Date()});
        prisma.message.count.mockResolvedValue(100000);
        expect((await service.persistSupportAutoReply('room',sourceId,botId,HUMAN_HANDOFF_REPLY,'FIXED')).created).toBe(true);
    });
    it('reproduces local guidance from fresh context, even after the model budget is exhausted', async () => {
        const { service, prisma } = setup('Put car up for 5000');
        prisma.message.count.mockResolvedValue(100000);
        const reply = localSupportGuidance('Put car up for 5000')!;
        expect((await service.persistSupportAutoReply('room', sourceId, botId, reply, 'FIXED')).created).toBe(true);
        expect(prisma.message.create.mock.calls[0][0].data.content).toContain('£5,000');
        expect(prisma.message.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ chatRoomId: 'room' }) }));
    });
    it('rejects a fabricated or stale fixed answer instead of bypassing model guards', async () => {
        const { service, prisma, source } = setup('Put car up for 5000');
        const oldReply = localSupportGuidance('Put car up for 5000')!;
        expect((await service.persistSupportAutoReply('room', sourceId, botId, "I've listed your car for £5,000.", 'FIXED')).created).toBe(false);
        source.content = 'Put car up for 6000';
        expect((await service.persistSupportAutoReply('room', sourceId, botId, oldReply, 'FIXED')).created).toBe(false);
        expect(prisma.message.create).not.toHaveBeenCalled();
    });
});
