import { AuctionsService } from './auctions.service';
import { dealerWorkspaceRequests } from '../dealers/dealer-workspace-context';
function harness() {
 const auction={id:'auction-1',startTime:new Date('2026-12-01T10:00:00Z'),status:'ENDED',winnerId:null,deletedAt:null,listing:{sellerId:'seller',status:'ACTIVE',type:'AUCTION',deletedAt:null}};
 const prisma:any={
  dealerProfile:{findUnique:jest.fn().mockResolvedValue(null)},dealerStaff:{findFirst:jest.fn().mockResolvedValue(null)},
  auction:{findUnique:jest.fn().mockResolvedValue(auction),findMany:jest.fn().mockResolvedValue([auction]),count:jest.fn().mockResolvedValue(1)},
  user:{findUnique:jest.fn().mockResolvedValue({role:"DEALER",preferences:{}})},$executeRaw:jest.fn().mockResolvedValue(1)
 };
 const service=new AuctionsService(prisma,{} as any,{} as any,{} as any,{} as any,{hydrateMany:jest.fn(async a=>a)} as any,{} as any);
 return {service,prisma,auction};
}
describe('auction archive ownership and preserved history',()=>{
 it('archives only a personal view preference and can restore it',async()=>{
  const {service,prisma}=harness();
  await expect(service.archiveFromSellerList('auction-1','seller',true)).resolves.toEqual({id:'auction-1',archived:true});
  expect(prisma.$executeRaw.mock.calls[0].slice(1)).toEqual(['auction-1','auction-1:2026-12-01T10:00:00.000Z','seller']);
  await service.archiveFromSellerList('auction-1','seller',false);
  expect(prisma.$executeRaw.mock.calls[1].slice(1)).toEqual(['auction-1',null,'seller']);
 });
 it('rejects malformed input, other sellers, live auctions and unfinished sales',async()=>{
  const {service,prisma,auction}=harness();
  await expect(service.archiveFromSellerList('auction-1','seller','true' as any)).rejects.toThrow();
  await expect(service.archiveFromSellerList('auction-1','other',true)).rejects.toThrow(/own/);
  auction.status='ACTIVE';
  await expect(service.archiveFromSellerList('auction-1','seller',true)).rejects.toThrow(/Live auctions/);
  auction.status='ENDED';(auction as any).winnerId='buyer';
  await expect(service.archiveFromSellerList('auction-1','seller',true)).rejects.toThrow(/outstanding/);
  expect(prisma.$executeRaw).not.toHaveBeenCalled();
 });
 it('honours selected employee permissions and personal separation',async()=>{
  const {service,prisma}=harness();
  prisma.dealerStaff.findFirst.mockResolvedValue({role:'FINANCE_MANAGER',dealerProfile:{id:'employer',userId:'seller',isVerified:true}});
  const req={user:{id:'staff'},headers:{'x-carmazium-workspace':'dealer:employer'}};
  await expect(dealerWorkspaceRequests.run(req,()=>service.archiveFromSellerList('auction-1','staff',true))).rejects.toThrow(/auction changes/);
  prisma.dealerStaff.findFirst.mockResolvedValue({role:'SALES_AGENT',dealerProfile:{id:'employer',userId:'seller',isVerified:true}});
  await dealerWorkspaceRequests.run(req,()=>service.archiveFromSellerList('auction-1','staff',true));
  expect(prisma.$executeRaw.mock.calls[0].at(-1)).toBe('staff');
  await expect(dealerWorkspaceRequests.run({...req,headers:{'x-carmazium-workspace':'personal'}},()=>service.archiveFromSellerList('auction-1','staff',true))).rejects.toThrow(/own/);
 });
 it('reappears when a later auction run reuses the same auction id',async()=>{
  const {service,prisma,auction}=harness();
  prisma.user.findUnique.mockResolvedValue({preferences:{auctionHistoryArchives:{'auction-1':'auction-1:2026-12-01T10:00:00.000Z'}}});
  expect((await service.findMyAuctions('seller')).data[0].sellerManagement.archived).toBe(true);
  auction.startTime=new Date('2026-12-02T10:00:00Z');
  expect((await service.findMyAuctions('seller')).data[0].sellerManagement.archived).toBe(false);
 });
});
