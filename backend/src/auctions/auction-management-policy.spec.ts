import { auctionManagementPolicy as policy } from './auction-management-policy';
const vehicle = { status: 'ACTIVE', type: 'AUCTION', deletedAt: null };
describe('seller auction actions', () => {
 it.each(['ACTIVE','SCHEDULED'])('never archives or relists %s auctions', status => {
  expect(policy({status,listing:vehicle})).toMatchObject({canArchive:false,canRelist:false});
 });
 it('permits scheduled editing but locks a live auction', () => {
  expect(policy({status:'SCHEDULED',listing:vehicle})).toMatchObject({canEditAuction:true,canEditVehicle:true});
  expect(policy({status:'ACTIVE',listing:vehicle})).toMatchObject({canEditAuction:false,canEditVehicle:false});
 });
 it('allows an unsold ended auction to be edited, relisted and archived', () => {
  expect(policy({status:'ENDED',listing:vehicle})).toMatchObject({canEditVehicle:true,canRelist:true,canArchive:true});
 });
 it('preserves outstanding sales and handover actions', () => {
  expect(policy({status:'ENDED',listing:vehicle,winnerId:'buyer'})).toMatchObject({canEditVehicle:false,canRelist:false,canArchive:false});
  expect(policy({status:'ENDED',listing:vehicle,winnerId:'buyer',sellerBonusReleased:true})).toMatchObject({canEditVehicle:false,canRelist:false,canArchive:true});
 });
 it('retired copies can be archived but not edited or relisted', () => {
  expect(policy({status:'CANCELLED',listing:{...vehicle,deletedAt:new Date()}})).toMatchObject({canEditVehicle:false,canRelist:false,canArchive:true});
 });
 it('retains pending provisional offers until the response window expires', () => {
  const now=Date.now(), auction={status:'ENDED',listing:vehicle,provisionalOfferBidId:'bid',provisionalOfferedAt:new Date(now-1000)};
  expect(policy(auction,true,now)).toMatchObject({canEditVehicle:false,canRelist:false,canArchive:false});
  expect(policy(auction,true,now+73*3600000)).toMatchObject({canRelist:true,canArchive:true});
 });
 it('does not grant management actions to read-only staff', () => {
  expect(policy({status:'ENDED',listing:vehicle},false)).toMatchObject({canEditVehicle:false,canEditAuction:false,canRelist:false,canArchive:false});
 });
});
