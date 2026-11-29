import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { TermsService, TERMS_SHA256, TERMS_VERSION } from './terms.service';
const integration=process.env.TRADE_POSTGRES_TEST==='1'?describe:describe.skip;
integration('Terms acceptance with disposable PostgreSQL',()=>{
 let prisma:PrismaService,service:TermsService;const ids:string[]=[];
 beforeAll(async()=>{
  if(!process.env.DATABASE_URL?.includes('@127.0.0.1:5432/carmazium_damage_qa'))throw new Error('Requires the disposable CI PostgreSQL database');
  prisma=new PrismaService();service=new TermsService(prisma);
  for(let i=0;i<2;i++)ids.push((await prisma.user.create({data:{email:`terms-${randomUUID()}@invalid.example`,passwordHash:'synthetic-only'}})).id);
 });
 afterAll(async()=>{if(!prisma)return;await prisma.notification.deleteMany({where:{userId:{in:ids}}});await prisma.user.deleteMany({where:{id:{in:ids}}});await prisma.$disconnect()});
 it('concurrent notice reads preserve one timestamp and never grant acceptance',async()=>{
  const reads=await Promise.all(Array.from({length:6},()=>service.status(ids[0])));
  expect(new Set(reads.map(r=>r.notifiedAt.toISOString())).size).toBe(1);
  expect(reads.every(r=>!r.accepted)).toBe(true);
  expect(await prisma.notification.count({where:{userId:ids[0],type:'TERMS_UPDATE'}})).toBe(1);
  expect(await prisma.termsAcceptance.count({where:{userId:ids[0]}})).toBe(0);
  expect(await prisma.termsNoticeDelivery.count({where:{userId:ids[0]}})).toBe(1);
 });
 it('cannot backdate or erase notice history by editing the inbox',async()=>{
  const before=await service.status(ids[0]);
  await prisma.notification.updateMany({where:{userId:ids[0]},data:{createdAt:new Date('2020-01-01T00:00:00Z')}});
  expect((await service.status(ids[0])).notifiedAt).toEqual(before.notifiedAt);
  await prisma.notification.deleteMany({where:{userId:ids[0]}});
  expect((await service.status(ids[0])).notifiedAt).toEqual(before.notifiedAt);
 });
 it('concurrent acceptance writes one immutable record and isolates the other account',async()=>{
  const body={version:TERMS_VERSION,sha256:TERMS_SHA256,explicitAcceptance:true,channel:'WEB'};
  const accepts=await Promise.all(Array.from({length:6},()=>service.accept(ids[0],body)));
  expect(new Set(accepts.map(r=>r.acceptance.id)).size).toBe(1);
  expect((await service.status(ids[1])).accepted).toBe(false);
  const before=accepts[0].acceptance;
  expect((await service.accept(ids[0],{...body,channel:'ANDROID'})).acceptance).toEqual(before);
 });
});
