import {createHash} from 'node:crypto';
import {ConfigService} from '@nestjs/config';
import {TermsService, TERMS_VERSION, TERMS_SHA256} from './terms.service';
import {ACCOUNT_PARTNER_NOTICE as notice, ACCOUNT_PARTNER_NOTICE_SHA256 as sha, ACCOUNT_NOTICE_RECEIPT_VERSION, validAccountNotice} from './account-partner-notice';
import {relistingAccountNoticePermission, accountPartnerPermission, partnerPermissionWhere, withdrawnPartnerPermission} from '../listings/account-partner-permission';
const now=new Date('2026-12-03T18:00:00Z');
const original=new Date('2026-12-01T17:00:00Z');
const terms={userId:'seller',version:TERMS_VERSION,documentSha256:TERMS_SHA256,channel:'WEB',acceptedAt:original};
const receipt={id:'receipt',userId:'seller',version:notice.version,documentSha256:sha,acceptedAt:original,channel:'WEB',withdrawnAt:null};
const body={version:TERMS_VERSION,sha256:TERMS_SHA256,channel:'ANDROID',explicitAcceptance:true,accountNotice:{version:notice.version,sha256:sha,acknowledged:true}};
function store(row:any=receipt){return {user:{findFirst:jest.fn().mockResolvedValue({id:'seller'}),findUnique:jest.fn().mockResolvedValue({role:'ADMIN',deletedAt:null})},termsAcceptance:{findUnique:jest.fn().mockResolvedValue(terms),upsert:jest.fn().mockResolvedValue(terms)},accountPartnerNotice:{findUnique:jest.fn().mockResolvedValue(row),upsert:jest.fn().mockResolvedValue(row),updateMany:jest.fn().mockResolvedValue({count:1})}} as any}
function service(db:any,on=true){return new TermsService(db,{get:()=>on?'true':'false'} as unknown as ConfigService)}
describe('account BuySmart notice and listing derivation',()=>{
 it('pins the actual account-scoped document and linked notices',()=>{expect(createHash('sha256').update(JSON.stringify(notice)).digest('hex')).toBe(sha)});
 it.each(['seller','admin'])('preserves existing listing evidence when %s relists without an account notice',async actor=>{expect(await relistingAccountNoticePermission(store(null),'seller',actor,{}, {sellerId:'seller'},now,true)).toEqual({});});
 it('is disabled by default even with the rejected legacy Terms approval flag',async()=>{
  const db=store();await expect(service(db,false).accept('seller',body)).rejects.toThrow();
  expect(db.termsAcceptance.upsert).not.toHaveBeenCalled();
  expect(JSON.stringify(partnerPermissionWhere(true))).not.toContain(ACCOUNT_NOTICE_RECEIPT_VERSION);
  expect(JSON.stringify(partnerPermissionWhere(false,true))).toContain(ACCOUNT_NOTICE_RECEIPT_VERSION);
 });
 it.each([{...body,accountNotice:{...body.accountNotice,acknowledged:false}}, {...body,accountNotice:{...body.accountNotice,sha256:'wrong'}}, {...body,accountNotice:{...body.accountNotice,version:'old'}}])('rejects invalid acknowledgement before recording any receipt',async input=>{
  const db=store();await expect(service(db).accept('seller',input)).rejects.toThrow();expect(db.termsAcceptance.upsert).not.toHaveBeenCalled();
 });
 it('stores only the authenticated account, without changing its original Terms receipt',async()=>{
  const db=store();const result=await service(db).accept('seller',{...body,userId:'victim',acceptedAt:'2000-01-01'} as any);
  expect(result.acceptance).toEqual(terms);expect(result.accountNoticeAccepted).toBe(true);
  expect(db.accountPartnerNotice.upsert).toHaveBeenCalledWith({where:{userId_version:{userId:'seller',version:notice.version}},update:{},create:{userId:'seller',version:notice.version,documentSha256:sha,channel:'ANDROID'}});
 });
 it.each(['WEB','ANDROID','IOS'])('links a later %s listing to original evidence without a new customer declaration',async channel=>{
  const result=await accountPartnerPermission(store(),'seller','seller',{partnerDisclosureChannel:channel},undefined,now);
  expect(result).toMatchObject({partnerAccountNoticeId:'receipt',partnerDistributionAcceptedAt:original,partnerDisclosureChannel:'WEB',partnerPermissionDerivedAt:now,partnerPermissionDerivedBy:'seller',partnerDisclosureVersion:ACCOUNT_NOTICE_RECEIPT_VERSION});
 });
 it('allows an authorized admin relist of the same seller, and records the admin rather than impersonating seller acceptance',async()=>{
  const result=await accountPartnerPermission(store(),'seller','admin',{}, {sellerId:'seller'},now,true);
  expect(result).toMatchObject({partnerAccountNoticeId:'receipt',partnerPermissionDerivedBy:'admin',partnerDistributionAcceptedAt:original});
 });
 it.each(['other',null])('does not use a different source seller %s',async sellerId=>{
  expect((await accountPartnerPermission(store(),'seller','admin',{}, {sellerId},now,true)).partnerAccountNoticeId).toBeUndefined();
 });
 it('rejects ordinary staff and deleted admin accounts',async()=>{
  for(const admin of [{role:'DEALER',deletedAt:null},{role:'ADMIN',deletedAt:now}]){
   const db=store();db.user.findUnique.mockResolvedValue(admin);
   expect((await accountPartnerPermission(db,'seller','admin',{}, {sellerId:'seller'},now,true)).partnerAccountNoticeId).toBeUndefined();
  }
 });
 it.each([null,{...receipt,userId:'other'},{...receipt,version:'old'},{...receipt,documentSha256:'wrong'},{...receipt,channel:'ADMIN'},{...receipt,acceptedAt:new Date('invalid')},{...receipt,acceptedAt:new Date('2030-01-01')},{...receipt,withdrawnAt:now}])('excludes missing, stale, future, forged or withdrawn account receipts',async row=>{
  expect(validAccountNotice(row,'seller',now)).toBe(false);
  expect((await accountPartnerPermission(store(row),'seller','seller',{},undefined,now)).partnerAccountNoticeId).toBeUndefined();
 });
 it('cannot override a listing objection by relisting or accepting the account notice again',async()=>{
  expect(await accountPartnerPermission(store(),'seller','seller',{},withdrawnPartnerPermission(),now,true)).toEqual(withdrawnPartnerPermission());
  const result=await service(store({...receipt,withdrawnAt:now})).accept('seller',body);expect(result.accountNoticeAccepted).toBe(false);
 });
 it('withdrawal preserves the original acknowledgement and excludes both old and new receipt routes',async()=>{
  const db=store();await service(db).withdrawAccountNotice('seller');
  expect(db.accountPartnerNotice.updateMany).toHaveBeenCalledWith({where:{userId:'seller',withdrawnAt:null},data:{withdrawnAt:expect.any(Date)}});
  expect(db.accountPartnerNotice.upsert).not.toHaveBeenCalled();
  for(const approved of [false,true]) expect(partnerPermissionWhere(false,approved)).toMatchObject({seller:{is:{partnerNotices:{none:{withdrawnAt:{not:null}}}}}});
 });
});
