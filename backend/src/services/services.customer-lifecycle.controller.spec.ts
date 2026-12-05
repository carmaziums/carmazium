import { ServicesController } from './services.controller';
import { ServiceOperationsController } from './service-operations.controller';

describe('Customer lifecycle controller authority separation', () => {
    const user = { id: 'staff', role: 'BUYER' };
    const providerActor = { isStaff: true, contractorProfileId: 'provider-business', actingUserId: 'staff' };
    let services: any, team: any, controller: ServicesController;
    beforeEach(() => {
        services = { getJob: jest.fn().mockResolvedValue({ customerId: 'owner', viewerRole: 'customer' }),
            requestJobChange: jest.fn(), acceptReschedule: jest.fn() };
        team = { tryResolveActor: jest.fn().mockResolvedValue(providerActor),
            contractorProfileForJob: jest.fn().mockResolvedValue('provider-business'),
            logAction: jest.fn(), assertJobPermission: jest.fn() };
        controller = new ServicesController(services, team);
    });
    it('does not record a customer view as a provider-staff view for mixed-role accounts', async () => {
        await controller.getOne({}, user, 'job');
        expect(services.getJob).toHaveBeenCalledWith(expect.objectContaining({ userId: 'staff' }), 'job');
        expect(team.logAction).not.toHaveBeenCalled();
        services.getJob.mockResolvedValue({ viewerRole: 'contractor' });
        await controller.getOne({}, user, 'job');
        expect(team.logAction).toHaveBeenCalledWith(providerActor, 'job', 'JOB_VIEWED');
    });
    it('requests a private statement only in the supplying owner workspace', async () => {
        for (const [actor, allowed] of [[null, false], [{isStaff:true,businessOwnerUserId:user.id}, false],
            [{isStaff:false,businessOwnerUserId:'other'}, false], [{isStaff:false,businessOwnerUserId:user.id}, true]] as const) {
            team.tryResolveActor.mockResolvedValueOnce(actor);
            await controller.getOne({},user,'job');
            expect(services.getJob).toHaveBeenLastCalledWith(expect.objectContaining({includeSupplierStatement:allowed}),'job');
        }
    });
    it('retains actual actor identity for customer change and reschedule calls', async () => {
        const dto = { kind: 'RESCHEDULE', reason: 'Synthetic reason' } as any;
        await controller.requestChange(user, 'job', dto);
        await controller.acceptReschedule(user, 'job');
        expect(team.assertJobPermission).not.toHaveBeenCalled();
        expect(services.requestJobChange).toHaveBeenCalledWith('staff', 'provider-business', 'job', dto);
        expect(services.acceptReschedule).toHaveBeenCalledWith('staff', 'provider-business', 'job');
    });
    it('still requires provider management permission when the resolved view is not customer', async () => {
        services.getJob.mockResolvedValue({ viewerRole: 'contractor' });
        team.assertJobPermission.mockRejectedValue(new Error('No provider manage grant'));
        await expect(controller.acceptReschedule(user, 'job')).rejects.toThrow('No provider manage');
        expect(services.acceptReschedule).not.toHaveBeenCalled();
    });
    it('routes staff customer evidence through transactional customer checks, never admin bypass methods', async () => {
        const operations = { customerCompletionEvidence: jest.fn(), customerAddDisputeEntry: jest.fn(),
            customerUploadDisputeDocument: jest.fn(), adminAddDisputeEntry: jest.fn(), adminUploadDisputeDocument: jest.fn() };
        const ops = new ServiceOperationsController(operations as any, services, team);
        await ops.completionEvidence(user, 'job');
        await ops.addCaseNote(user, 'job', { note: 'Synthetic note' });
        await ops.addCaseEvidence(user, 'job', { synthetic: true }, { label: 'Synthetic file' });
        expect(operations.customerCompletionEvidence).toHaveBeenCalledWith('staff', 'job');
        expect(operations.customerAddDisputeEntry).toHaveBeenCalledWith('staff', 'job', { kind: 'NOTE', note: 'Synthetic note' });
        expect(operations.customerUploadDisputeDocument).toHaveBeenCalledWith('staff', 'job', { synthetic: true }, 'Synthetic file');
        expect(operations.adminAddDisputeEntry).not.toHaveBeenCalled();
        expect(operations.adminUploadDisputeDocument).not.toHaveBeenCalled();
        expect(team.assertJobPermission).not.toHaveBeenCalled();
    });
});
