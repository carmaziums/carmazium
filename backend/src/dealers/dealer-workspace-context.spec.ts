import { RolesGuard } from '../auth/guards/roles.guard';
import { VerifiedDealerGuard } from '../auth/guards/verified-dealer.guard';
import { assertTradeAuctionAccess } from '../auctions/trade-access';
import { ForbiddenException } from '@nestjs/common';
import { dealerWorkspaceRequests, requestedDealerWorkspace } from './dealer-workspace-context';
import { resolveDealerActor, resolveBusinessBuyerId, hasDealerPermission } from './dealer-access';

function database() {
    return {
        user: { findUnique: jest.fn().mockResolvedValue({ role: 'DEALER' }) },
        dealerProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'own', userId: 'employee', isVerified: false }) },
        dealerStaff: { findFirst: jest.fn(async ({ where }: any) =>
            where.userId === 'employee' && where.isActive && where.dealerProfileId === 'employer'
                ? { role: 'SALES_AGENT', dealerProfile: { id: 'employer', userId: 'business-owner', isVerified: true } }
                : null) },
    } as any;
}
function request<T>(workspace: string, work: () => T, id = 'employee') {
    return dealerWorkspaceRequests.run({ user: { id }, headers: { 'x-carmazium-workspace': workspace } }, work);
}

describe('explicit personal and work context', () => {
    it('keeps personal activity on the employee without changing the stored role', async () => {
        const db = database();
        await request('personal', async () => {
            await expect(resolveDealerActor(db, 'employee')).resolves.toBeNull();
            await expect(resolveBusinessBuyerId(db, 'employee')).resolves.toBe('employee');
        });
        expect(db.dealerProfile.findUnique).not.toHaveBeenCalled();
        expect(db.dealerStaff.findFirst).not.toHaveBeenCalled();
    });
    it('selects the verified employer despite an unverified owned dealer profile', async () => {
        const db = database();
        const actor = await request('dealer:employer', () => resolveDealerActor(db, 'employee'));
        expect(actor).toMatchObject({ ownerUserId: 'business-owner', isOwner: false, isVerified: true, role: 'SALES_AGENT' });
        expect(hasDealerPermission(actor!, 'MANAGE_INVENTORY')).toBe(true);
        expect(hasDealerPermission(actor!, 'MANAGE_TEAM')).toBe(false);
        expect(hasDealerPermission(actor!, 'PAY_AUCTION_FEE')).toBe(false);
        expect(db.dealerStaff.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { userId: 'employee', isActive: true, dealerProfileId: 'employer' },
        }));
    });
    it('allows explicit owned business selection and retains legacy callers', async () => {
        const db = database();
        expect(await request('dealer:own', () => resolveDealerActor(db, 'employee'))).toMatchObject({ isOwner: true, isVerified: false });
        expect(await resolveDealerActor(db, 'employee')).toMatchObject({ isOwner: true, dealerProfileId: 'own' });
    });
    it('rejects a forged business and revoked membership instead of falling back to ownership', async () => {
        const db = database();
        await expect(request('dealer:someone-else', () => resolveDealerActor(db, 'employee'))).rejects.toThrow(ForbiddenException);
        db.dealerStaff.findFirst.mockResolvedValue(null);
        await expect(request('dealer:employer', () => resolveDealerActor(db, 'employee'))).rejects.toThrow(ForbiddenException);
    });
    it('supports an employee who retains a personal primary role', async () => {
        const db = database();
        db.user.findUnique.mockImplementation(async ({where}:any)=>({role:where.id === 'business-owner'?'DEALER':'BUYER'}));
        await expect(request('dealer:employer', () => resolveBusinessBuyerId(db, 'employee'))).resolves.toBe('business-owner');
        await expect(request('personal', () => resolveBusinessBuyerId(db, 'employee'))).resolves.toBe('employee');
    });
    it('does not apply one human request context to another user or background task', () => {
        request('dealer:employer', () => {
            expect(requestedDealerWorkspace('employee')).toBe('dealer:employer');
            expect(requestedDealerWorkspace('someone-else')).toBeUndefined();
        });
        expect(requestedDealerWorkspace('employee')).toBeUndefined();
        dealerWorkspaceRequests.run({ headers: { 'x-carmazium-workspace': 'dealer:employer' } },
            () => expect(requestedDealerWorkspace('employee')).toBeUndefined());
    });
    it('isolates simultaneous personal and employer requests', async () => {
        const db = database();
        const [personal, employer] = await Promise.all([
            request('personal', async () => { await Promise.resolve(); return resolveDealerActor(db, 'employee'); }),
            request('dealer:employer', async () => { await Promise.resolve(); return resolveDealerActor(db, 'employee'); }),
        ]);
        expect(personal).toBeNull();
        expect(employer?.ownerUserId).toBe('business-owner');
    });
    it('rejects malformed workspace hints', async () => {
        await expect(request('admin', () => resolveDealerActor(database(), 'employee'))).rejects.toThrow(ForbiddenException);
    });
});

describe('workspace role and verification boundaries',()=>{
 function context(req:any){return {getHandler:()=>null,getClass:()=>null,switchToHttp:()=>({getRequest:()=>req})} as any;}
 it('admits a verified employee without converting BUYER to DEALER',async()=>{
  const db=database();db.user.findUnique.mockImplementation(async ({where}:any)=>({id:where.id,role:where.id === 'business-owner'?'DEALER':'BUYER'}));
  const req={user:{id:'employee',role:'BUYER'},method:'GET',headers:{'x-carmazium-workspace':'dealer:employer'}};
  await dealerWorkspaceRequests.run(req,async()=>{
   await expect(new RolesGuard({getAllAndOverride:()=>['DEALER']} as any,db,{} as any).canActivate(context(req))).resolves.toBe(true);
   await expect(new VerifiedDealerGuard(db).canActivate(context(req))).resolves.toBe(true);
   await expect(assertTradeAuctionAccess(db,'employee')).resolves.toBeUndefined();
   expect(req.user.role).toBe('BUYER');
  });
 });
 it('personal mode cannot grant dealer browsing or admin rights',async()=>{
  const db=database();db.user.findUnique.mockImplementation(async ({where}:any)=>({id:where.id,role:where.id === 'business-owner'?'DEALER':'BUYER'}));
  const req={user:{id:'employee',role:'BUYER'},method:'GET',headers:{'x-carmazium-workspace':'personal'}};
  await dealerWorkspaceRequests.run(req,async()=>{
   await expect(new VerifiedDealerGuard(db).canActivate(context(req))).rejects.toThrow();
   await expect(assertTradeAuctionAccess(db,'employee')).rejects.toThrow();
  });
  req.headers['x-carmazium-workspace']='dealer:employer';
  await expect(dealerWorkspaceRequests.run(req,()=>new RolesGuard({getAllAndOverride:()=>['ADMIN']} as any,db,{} as any).canActivate(context(req)))).rejects.toThrow();
 });
 it('a personal primary role cannot select an old owned dealer profile',async()=>{
  const db=database();db.user.findUnique.mockResolvedValue({role:'BUYER'});
  await expect(request('dealer:own',()=>resolveDealerActor(db,'employee'))).rejects.toThrow(/Activate dealer/);
 });
});

it('rejects a selected employer whose owner has returned to a personal account',async()=>{const db=database();db.user.findUnique.mockResolvedValue({role:'BUYER'});await expect(request('dealer:employer',()=>resolveDealerActor(db,'employee'))).rejects.toThrow(/no longer has active dealer access/);});
