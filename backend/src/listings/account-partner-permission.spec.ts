import { approvedPartnerListingIds } from './account-partner-permission';
import { accountPartnerPermission, ACCOUNT_PARTNER_PERMISSION_VERSION, partnerPermissionWhere, withdrawnPartnerPermission } from './account-partner-permission';
import { TERMS_SHA256, TERMS_VERSION } from '../terms/terms.service';
import { PARTNER_DISCLOSURE, PARTNER_DISCLOSURE_SHA256 } from './partner-disclosure';

const acceptedAt = new Date('2026-11-30T09:40:32.925Z');
const submittedAt = new Date('2026-11-30T09:52:38.917Z');
const original = { userId: 'seller', version: TERMS_VERSION, documentSha256: TERMS_SHA256, channel: 'WEB', acceptedAt };
const listingReceipt = { partnerDistributionAcceptedAt: acceptedAt, partnerDisclosureVersion: PARTNER_DISCLOSURE.version,
  partnerDisclosureSha256: PARTNER_DISCLOSURE_SHA256, partnerDisclosureChannel: 'WEB' };
const current = { partnerDistributionAccepted: true, partnerDisclosureVersion: PARTNER_DISCLOSURE.version,
  partnerDisclosureSha256: PARTNER_DISCLOSURE_SHA256, partnerDisclosureChannel: 'ANDROID' };
const db = (receipt: any) => ({ termsAcceptance: { findUnique: jest.fn().mockResolvedValue(receipt) } } as any);

describe('one account permission across new seller submissions', () => {
  it('does not release account-derived records before the separate disclosure mechanism is approved', () => {
    expect(partnerPermissionWhere()).toMatchObject({partnerDisclosureVersion: PARTNER_DISCLOSURE.version, partnerDisclosureSha256: PARTNER_DISCLOSURE_SHA256});
    expect(partnerPermissionWhere(true)).toEqual(partnerPermissionWhere());
    expect(partnerPermissionWhere(false)).toEqual(partnerPermissionWhere());
  });
  it('preserves the original WEB receipt for a later mobile submission without claiming a separate disclosure was accepted', async () => {
    const store=db(original);
    const result=await accountPartnerPermission(store,'seller','seller',{partnerDisclosureChannel:'ANDROID'},undefined,submittedAt);
    expect(result).toEqual({partnerDistributionAcceptedAt:acceptedAt,partnerDisclosureVersion:ACCOUNT_PARTNER_PERMISSION_VERSION,
      partnerDisclosureSha256:TERMS_SHA256,partnerDisclosureChannel:'WEB'});
    expect(original.acceptedAt).toBe(acceptedAt);
    expect(result.partnerDisclosureVersion).not.toBe(PARTNER_DISCLOSURE.version);
    expect(store.termsAcceptance.findUnique).toHaveBeenCalledWith({where:{userId_version:{userId:'seller',version:TERMS_VERSION}}});
  });
  it.each([null, {...original,userId:'other'}, {...original,version:'old'}, {...original,documentSha256:'wrong'},
    {...original,acceptedAt:new Date('2026-12-01')}, {...original,acceptedAt:new Date('invalid')}, {...original,channel:'ADMIN'}])(
    'does not derive permission from absent, wrong, future or invalid account evidence (%j)',async receipt=>{
      expect((await accountPartnerPermission(db(receipt),'seller','seller',{},undefined,submittedAt)).partnerDistributionAcceptedAt).toBeNull();
    });
  it.each(['staff','admin',undefined])('does not use a seller receipt for a different actor %s',async actor=>{
    const store=db(original);
    expect((await accountPartnerPermission(store,'seller',actor,{},undefined,submittedAt)).partnerDistributionAcceptedAt).toBeNull();
    expect(store.termsAcceptance.findUnique).not.toHaveBeenCalled();
  });
  it('a legacy submission before acceptance stays excluded',async()=>{
    expect((await accountPartnerPermission(db(original),'seller','seller',{},undefined,new Date('2026-11-11'))).partnerDistributionAcceptedAt).toBeNull();
  });
  it('an objection overrides account permission and survives a clone or photo update',async()=>{
    const store=db(original);
    const blocked=await accountPartnerPermission(store,'seller','seller',{partnerDistributionAccepted:false},undefined,submittedAt);
    expect(blocked).toEqual(withdrawnPartnerPermission());
    expect(await accountPartnerPermission(store,'seller','seller',{},blocked,submittedAt,true)).toEqual(blocked);
    expect(store.termsAcceptance.findUnique).not.toHaveBeenCalled();
  });
  it('only a fresh exact explicit declaration can lift a recorded objection',async()=>{
    expect(await accountPartnerPermission(db(original),'seller','seller',{partnerDistributionAccepted:true},withdrawnPartnerPermission(),submittedAt)).toEqual(withdrawnPartnerPermission());
    expect((await accountPartnerPermission(db(original),'seller','seller',current,withdrawnPartnerPermission(),submittedAt)).partnerDisclosureVersion).toBe(PARTNER_DISCLOSURE.version);
  });
  it('does not copy another listing acknowledgement into a new clone',async()=>{
    expect((await accountPartnerPermission(db(null),'seller','seller',{},listingReceipt,submittedAt,true)).partnerDisclosureVersion).toBeNull();
  });
  it('does not copy a legacy or withdrawn acknowledgement into an unchanged clone',async()=>{
    expect((await accountPartnerPermission(db(null),'seller','seller',{}, {...listingReceipt,partnerDisclosureVersion:null},submittedAt,true)).partnerDistributionAcceptedAt).toBeNull();
  });
  it('clears per-listing evidence when photographs are replaced without a current account licence or declaration',async()=>{
    expect((await accountPartnerPermission(db(null),'seller','seller',{},listingReceipt,submittedAt)).partnerDistributionAcceptedAt).toBeNull();
  });
  it('requires a current listing acknowledgement and current active account licence even with the old flag enabled',()=>{
    const where=partnerPermissionWhere(true);
    expect(where.partnerDistributionAcceptedAt).toEqual({not:null});
    expect(where).toMatchObject({partnerDisclosureVersion:PARTNER_DISCLOSURE.version,partnerDisclosureSha256:PARTNER_DISCLOSURE_SHA256,
      seller:{is:{deletedAt:null,termsAcceptances:{some:{version:TERMS_VERSION,documentSha256:TERMS_SHA256}}}}});
    expect(JSON.stringify(where)).not.toContain(ACCOUNT_PARTNER_PERMISSION_VERSION);
  });
  it('records the fresh listing acknowledgement rather than overwriting it with the earlier account receipt',async()=>{
    const result=await accountPartnerPermission(db(original),'seller','seller',current,undefined,submittedAt);
    expect(result).toEqual({...listingReceipt,partnerDistributionAcceptedAt:submittedAt,partnerDisclosureChannel:'ANDROID'});
    expect(original.acceptedAt).toBe(acceptedAt);
  });
  it.each([null,{...original,userId:'other'}])('does not accept a listing acknowledgement without matching account permission',async receipt=>{
    expect((await accountPartnerPermission(db(receipt),'seller','seller',current,undefined,submittedAt)).partnerDisclosureVersion).toBeNull();
  });
  it('preserves withdrawal when a different actor supplies current declaration metadata',async()=>{
    expect(await accountPartnerPermission(db(original),'seller','admin',current,withdrawnPartnerPermission(),submittedAt)).toEqual(withdrawnPartnerPermission());
  });
  it('does not record a seller declaration submitted by a different actor',async()=>{
    expect((await accountPartnerPermission(db(original),'seller','admin',current,undefined,submittedAt)).partnerDisclosureVersion).toBeNull();
  });
});


describe('approved SimpleDMS inventory', () => {
 const id='11111111-1111-4111-8111-111111111111';
 it.each([undefined, '', ' ', '*', 'all', id+',', id+',invalid', Array(101).fill(id).join(',')])('fails closed for absent or malformed scope: %s', raw => {
  expect(approvedPartnerListingIds(raw)).toEqual([]);
 });
 it('accepts only explicit IDs and deduplicates them', () => {
  expect(approvedPartnerListingIds(' '+id+', '+id+' ')).toEqual([id]);
 });
});
