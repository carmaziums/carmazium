import { Prisma } from '@prisma/client';
import { TermsService, TERMS_SHA256, TERMS_VERSION } from './terms.service';
import { TermsController } from './terms.controller';

describe('Explicit Terms acceptance and notice isolation',()=>{
 let prisma:any, service:TermsService;let acceptances:Map<string,any>,notices:Map<string,any>,receipts:Map<string,any>;
 beforeEach(()=>{
  acceptances=new Map();notices=new Map();receipts=new Map();
  prisma={user:{findFirst:jest.fn().mockResolvedValue({id:'owner'}),count:jest.fn().mockResolvedValue(1),findMany:jest.fn().mockResolvedValue([{id:'owner'}])},
   termsAcceptance:{findUnique:jest.fn(({where})=>acceptances.get(where.userId_version.userId)||null),upsert:jest.fn(({create})=>{if(!acceptances.has(create.userId))acceptances.set(create.userId,{...create,acceptedAt:new Date('2026-11-29T12:00:00Z')});return acceptances.get(create.userId)})},
   notification:{upsert:jest.fn(({create})=>{if(!notices.has(create.id))notices.set(create.id,{...create,createdAt:new Date('2026-11-29T12:00:00Z')});return notices.get(create.id)}),count:jest.fn(()=>notices.size)}};
  prisma.termsNoticeDelivery={upsert:jest.fn(({create})=>{if(!receipts.has(create.userId))receipts.set(create.userId,{...create,notifiedAt:new Date('2026-11-29T12:00:00Z')});return receipts.get(create.userId)}),count:jest.fn(()=>receipts.size)};
  prisma.$transaction=jest.fn(fn=>fn(prisma));
  service=new TermsService(prisma);
 });
 const body={version:TERMS_VERSION,sha256:TERMS_SHA256,explicitAcceptance:true,channel:'WEB'};
 it.each([{}, {...body,explicitAcceptance:false},{...body,explicitAcceptance:'true'},{...body,version:'old'},{...body,sha256:'forged'},{...body,channel:'API'}])('rejects invalid or implicit acceptance %j',async input=>{
  await expect(service.accept('owner',input)).rejects.toThrow();expect(prisma.termsAcceptance.upsert).not.toHaveBeenCalled();
 });
 it('records only the authenticated user and preserves first acceptance on retries',async()=>{
  const a=await service.accept('owner',{...body,userId:'victim'} as any);const b=await service.accept('owner',{...body,channel:'ANDROID'});
  expect(a).toEqual(b);expect(b.acceptance.userId).toBe('owner');expect(b.acceptance.channel).toBe('WEB');expect(acceptances.size).toBe(1);
 });
 it('returns the winning immutable receipt after a concurrent insert conflict',async()=>{
  const first=await service.accept('owner',body);
  prisma.termsAcceptance.upsert.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('conflict',{code:'P2002',clientVersion:'test'}));
  expect(await service.accept('owner',{...body,channel:'ANDROID'})).toEqual(first);
 });
 it('does not conceal unrelated database failures',async()=>{
  prisma.termsAcceptance.upsert.mockRejectedValueOnce(new Error('database unavailable'));
  await expect(service.accept('owner',body)).rejects.toThrow('database unavailable');
 });
 it('a notice and repeat login never create acceptance or change first notice date',async()=>{
  const a=await service.status('owner');const b=await service.status('owner');
  expect(a.accepted).toBe(false);expect(b.notifiedAt).toEqual(a.notifiedAt);expect(b.earliestEffectiveAt.toISOString()).toBe('2026-12-29T12:00:00.000Z');expect(notices.size).toBe(1);expect(prisma.termsAcceptance.upsert).not.toHaveBeenCalled();
 });
 it('uses a protected delivery receipt even if the inbox row was backdated',async()=>{
  const original=await service.status('owner');
  for(const row of notices.values())row.createdAt=new Date('2020-01-01T00:00:00Z');
  const after=await service.status('owner');expect(after.notifiedAt).toEqual(original.notifiedAt);
  notices.clear();expect((await service.status('owner')).notifiedAt).toEqual(original.notifiedAt);
 });
 it('keeps account acceptance independent of listing/partner eligibility',async()=>{
  await service.accept('owner',body);expect(await service.status('owner')).toMatchObject({accepted:true});expect(Object.keys(prisma)).toEqual(['user','termsAcceptance','notification','termsNoticeDelivery','$transaction']);
 });
 it('rejects deleted or missing accounts',async()=>{prisma.user.findFirst.mockResolvedValue(null);await expect(service.accept('owner',body)).rejects.toThrow('Account not found');expect(acceptances.size).toBe(0)});
 it('only administrators can send or preview account-wide notices',async()=>{
  const controller=new TermsController(service);await expect(controller.notify({id:'owner',role:'BUYER'})).rejects.toThrow();await expect(controller.preview({id:'owner',role:'SELLER'})).rejects.toThrow();expect(notices.size).toBe(0);
 });
});
