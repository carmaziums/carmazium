import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
import { dealerWorkspaceRequests } from '../dealers/dealer-workspace-context';

describe('Service chat canonical access respects selected workspace', () => {
    const inScope = (userId: string, workspace: string, action: () => any) =>
        dealerWorkspaceRequests.run({ user: { id: userId }, headers: { 'x-carmazium-workspace': workspace } }, action);
    const room = { id: 'room', context: 'SERVICE_JOB', initiatorId: 'customer', participantId: 'provider',
        initiator: { id: 'customer', role: 'BUYER' }, participant: { id: 'provider', role: 'CONTRACTOR' },
        serviceJob: { id: 'job', customerId: 'customer', contractorId: 'provider-profile',
            contractor: { userId: 'provider' }, serviceType: 'DELIVERY' } };
    const setup = () => {
        const prisma: any = { chatRoom: { findUnique: jest.fn().mockResolvedValue(room) },
            dealerProfile: { findFirst: jest.fn().mockResolvedValue({ id: 'other', userId: 'another-owner' }) },
            dealerStaff: { findFirst: jest.fn().mockResolvedValue(null) } };
        const team: any = { tryResolveActor: jest.fn().mockResolvedValue(null) };
        const service = new ChatService(prisma, {} as any, {} as any, {} as any, team, {} as any, {} as any);
        return { service, prisma, team };
    };
    it('does not bypass workspace authority just because the caller is a canonical customer', async () => {
        const { service } = setup();
        await expect(inScope('customer', 'dealer:other', () => service.getRoom('room', 'customer'))).rejects.toThrow('workspace');
        await expect(inScope('customer', 'personal', () => service.getRoom('room', 'customer'))).resolves.toMatchObject({ id: 'room' });
    });
    it('does not inherit provider rights in Personal; unscoped legacy provider ownership remains valid', async () => {
        const { service } = setup();
        await expect(inScope('provider', 'personal', () => service.getRoom('room', 'provider'))).rejects.toThrow('workspace');
        await expect(service.getRoom('room', 'provider')).resolves.toMatchObject({ id: 'room' });
    });
    it('advertises the authenticated actor and syntax-validated selection without granting room rights', async () => {
        const controller = new ChatController({} as any, {} as any, {} as any, {} as any);
        const result: any = await inScope('actor', 'dealer:a', () => controller.workspaceContext({ id: 'actor' }));
        expect(result.data).toEqual({ version: 1, userId: 'actor', workspace: 'dealer:a' });
        const other: any = await inScope('actor', 'dealer:a', () => controller.workspaceContext({ id: 'other' }));
        expect(other.data.workspace).toBeNull();
        await expect(inScope('actor', 'dealer:invalid/path', () => controller.workspaceContext({ id: 'actor' }))).rejects.toThrow();
    });
});
