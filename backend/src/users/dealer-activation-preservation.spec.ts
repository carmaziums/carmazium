import { UsersService } from './users.service';
import { UserRole } from '@prisma/client';

describe('existing provider activates dealer access on the same account', () => {
  it('changes only the allowed role and preserves existing identity, business, KYC and capabilities', async () => {
    const account = {id:'existing-provider',role:UserRole.CONTRACTOR,passwordHash:'private',dealerProfileId:'shared-business'};
    const prisma = {user:{findUnique:jest.fn().mockResolvedValue(account),update:jest.fn(async ({data})=>({...account,...data})),create:jest.fn()},dealerProfile:{create:jest.fn(),update:jest.fn()},contractorCapability:{update:jest.fn(),deleteMany:jest.fn()}};
    const service = new UsersService(prisma as any,{} as any,{get:()=>undefined} as any);
    const result = await service.requestRoleElevation(account.id,UserRole.DEALER);
    expect(prisma.user.update).toHaveBeenCalledWith({where:{id:account.id},data:{role:'DEALER'}});
    expect(result).toMatchObject({id:account.id,role:'DEALER',dealerProfileId:'shared-business'});
    expect(result).not.toHaveProperty('passwordHash');
    expect(prisma.user.create).not.toHaveBeenCalled();expect(prisma.dealerProfile.create).not.toHaveBeenCalled();expect(prisma.dealerProfile.update).not.toHaveBeenCalled();expect(prisma.contractorCapability.update).not.toHaveBeenCalled();expect(prisma.contractorCapability.deleteMany).not.toHaveBeenCalled();
  });
});
