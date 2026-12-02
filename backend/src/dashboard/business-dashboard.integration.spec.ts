import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { BusinessDashboardService } from './business-dashboard.service';
import { UsersService } from '../users/users.service';

const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
integration('Business dashboard with disposable PostgreSQL', () => {
 let prisma:PrismaService, dashboard:BusinessDashboardService, users:UsersService;
 let userId:string, businessId:string;
 beforeAll(async()=>{
  if (!process.env.DATABASE_URL?.includes('@127.0.0.1:5432/carmazium_damage_qa')) throw Error('Requires the disposable CI PostgreSQL database');
  prisma=new PrismaService();
  const user=await prisma.user.create({data:{email:`dashboard-${randomUUID()}@invalid.example`,passwordHash:'synthetic-only',role:'DEALER',preferences:{adminDashboardCardIds:['existing'],businessDashboardLayouts:{other:{revision:7,preferences:{order:[],hidden:[]}}}},dealerProfile:{create:{companyName:'Synthetic dashboard test',vatNumber:randomUUID(),isVerified:true}}},include:{dealerProfile:true}});
  userId=user.id;businessId=user.dealerProfile!.id;
  dashboard=new BusinessDashboardService(prisma,{get:()=> 'true'} as any,{tryResolveActor:async()=>null} as any);
  users=new UsersService(prisma,{} as any,{get:()=>undefined} as any);
 });
 afterAll(async()=>{if(prisma){if(userId){await prisma.dealerProfile.deleteMany({where:{userId}});await prisma.user.delete({where:{id:userId}})}await prisma.$disconnect()}});
 it('allows exactly one competing save per revision and persists the winning layout',async()=>{
  const saves=await Promise.allSettled(['rose','ocean'].map(theme=>dashboard.save(userId,{businessId,expectedRevision:0,preferences:{order:['dealer-stock'],hidden:[],appearance:{'dealer-stock':{theme,size:'wide',metric:'allListings'}}}})));
  expect(saves.filter(s=>s.status==='fulfilled')).toHaveLength(1);expect(saves.filter(s=>s.status==='rejected')).toHaveLength(1);
  const data=await dashboard.get(userId);expect(data.revision).toBe(1);expect(data.preferences.appearance!['dealer-stock'].size).toBe('wide');
  expect((await prisma.user.findUniqueOrThrow({where:{id:userId}})).preferences).toMatchObject({adminDashboardCardIds:['existing'],businessDashboardLayouts:{other:{revision:7}}});
 });
 it('concurrent profile preference writes cannot erase a dashboard save',async()=>{
  const current=await dashboard.get(userId);
  await Promise.all([dashboard.save(userId,{businessId,expectedRevision:current.revision,preferences:{order:[],hidden:['dealer-stock']}}),users.updateProfile(userId,{preferences:{theme:'dark'}})]);
  const profile=await prisma.user.findUniqueOrThrow({where:{id:userId}});
  expect(profile.preferences).toMatchObject({theme:'dark',adminDashboardCardIds:['existing'],businessDashboardLayouts:{other:{revision:7},[businessId]:{revision:2,preferences:{hidden:['dealer-stock']}}}});
 });
 it('blocks generic profile updates from bypassing layout validation or revision checks',async()=>{
  await users.updateProfile(userId,{preferences:{businessDashboardLayouts:{},notifications:{email:false}}});
  expect((await prisma.user.findUniqueOrThrow({where:{id:userId}})).preferences).toMatchObject({notifications:{email:false}});
  expect((await dashboard.get(userId)).revision).toBe(2);
 });
 it('reset removes cosmetic choices while retaining the account, business and other preferences',async()=>{
  await dashboard.save(userId,{businessId,expectedRevision:2,preferences:{order:[],hidden:[]}});
  const data=await dashboard.get(userId);expect(data.businessId).toBe(businessId);expect(data.revision).toBe(3);expect(data.preferences).toMatchObject({order:[],hidden:[]});
  const profile=await prisma.user.findUniqueOrThrow({where:{id:userId}});expect(profile.role).toBe('DEALER');expect(profile.preferences).toMatchObject({theme:'dark',adminDashboardCardIds:['existing']});
 });
});
