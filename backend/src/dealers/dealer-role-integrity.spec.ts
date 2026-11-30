import { assertDealerRoleRetained } from './dealer-role-integrity';
import { UserRole } from '@prisma/client';
describe('verified dealer role retention',()=>{
    const db:any={dealerProfile:{findUnique:jest.fn()}};
    beforeEach(()=>db.dealerProfile.findUnique.mockResolvedValue({isVerified:true,deletedAt:null}));
    it.each(['BUYER','SELLER','CONTRACTOR'])('rejects replacement with %s, preserving separate profiles',async role=>{
        await expect(assertDealerRoleRetained(db,'owner',role as UserRole)).rejects.toThrow('retain dealer access');
    });
    it('allows an unverified applicant to choose their account type',async()=>{db.dealerProfile.findUnique.mockResolvedValue({isVerified:false});
        await expect(assertDealerRoleRetained(db,'owner','BUYER')).resolves.toBeUndefined();});
});
