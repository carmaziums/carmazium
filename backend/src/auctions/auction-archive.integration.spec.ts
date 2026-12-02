import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuctionsService } from './auctions.service';
const integration=process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
integration('auction archive preferences on disposable PostgreSQL',()=>{
 let prisma:PrismaService, service:AuctionsService, userId:string;
 const fixture=(id:string)=>({id,startTime:new Date('2026-12-01T10:00:00Z'),status:'ENDED',winnerId:null,deletedAt:null,listing:{sellerId:userId,status:'ACTIVE',type:'AUCTION',deletedAt:null}});
 beforeAll(async()=>{
  if(!process.env.DATABASE_URL?.includes('@127.0.0.1:5432/carmazium_damage_qa'))throw Error('Requires disposable CI PostgreSQL');
  prisma=new PrismaService();
  userId=(await prisma.user.create({data:{email:'archive-'+randomUUID()+'@invalid.example',passwordHash:'synthetic-only',role:'BUYER',preferences:{theme:'dark',businessDashboardLayouts:{untouched:{revision:3}}}}})).id;
  const db={user:prisma.user,dealerProfile:prisma.dealerProfile,dealerStaff:prisma.dealerStaff,$executeRaw:prisma.$executeRaw.bind(prisma),
   auction:{findUnique:async({where}:any)=>fixture(where.id),findMany:async()=>[fixture('first'),fixture('second')],count:async()=>2}};
  service=new AuctionsService(db as any,{} as any,{} as any,{} as any,{} as any,{hydrateMany:async(a:any)=>a} as any,{} as any);
 });
 afterAll(async()=>{if(prisma){if(userId)await prisma.user.delete({where:{id:userId}});await prisma.$disconnect();}});
 it('merges concurrent archives without erasing account or dashboard preferences',async()=>{
  await Promise.all(['first','second'].map(id=>service.archiveFromSellerList(id,userId,true)));
  expect((await prisma.user.findUniqueOrThrow({where:{id:userId}})).preferences).toMatchObject({theme:'dark',businessDashboardLayouts:{untouched:{revision:3}},auctionHistoryArchives:{first:'first:2026-12-01T10:00:00.000Z',second:'second:2026-12-01T10:00:00.000Z'}});
  expect((await service.findMyAuctions(userId)).data.every(a=>a.sellerManagement.archived)).toBe(true);
  await service.archiveFromSellerList('first',userId,false);
  const rows=(await service.findMyAuctions(userId)).data;
  expect(rows[0].sellerManagement.archived).toBe(false);expect(rows[1].sellerManagement.archived).toBe(true);
 });
});
