#!/usr/bin/env node
// SYNTHETIC ONLY. Never reads production configuration, customer data or secrets.
// Cold physical PostgreSQL copy + isolated restore + suppression replay using the
// actual partner service and Prisma schema. This is NOT a production restore.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const backend=path.join(root,'backend');
require(path.join(backend,'node_modules/ts-node')).register({project:path.join(backend,'tsconfig.json'),transpileOnly:true});
const {PrismaClient}=require(path.join(backend,'node_modules/@prisma/client'));
const {SimpleDmsService}=require(path.join(backend,'src/partner-api/simpledms.service.ts'));
const {SimpleDmsGuard}=require(path.join(backend,'src/partner-api/simpledms.guard.ts'));
const {PARTNER_DISCLOSURE,PARTNER_DISCLOSURE_SHA256}=require(path.join(backend,'src/listings/partner-disclosure.ts'));
const {TermsService,TERMS_VERSION,TERMS_SHA256}=require(path.join(backend,'src/terms/terms.service.ts'));
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'carmazium-synthetic-recovery-'));
const dbName='carmazium_synthetic_recovery';
const sourcePort=55432, restorePort=55433;
const url=port=>`postgresql://qa:synthetic_local_only@127.0.0.1:${port}/${dbName}?schema=public`;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function manifest(dir,prefix=''){
 return fs.readdirSync(path.join(dir,prefix),{withFileTypes:true}).flatMap(e=>{
  const name=path.join(prefix,e.name);assert(!e.isSymbolicLink(),'No external tablespace/symlink permitted in this fixture');
  return e.isDirectory()?manifest(dir,name):[{path:name,sha256:digest(fs.readFileSync(path.join(dir,name)))}];
 }).sort((a,b)=>a.path.localeCompare(b.path));
}
function verify(dir,expected){assert.deepEqual(manifest(dir),expected,'Backup integrity mismatch: keep recovery quarantined');}
async function main(){
 if(!process.env.CARMAZIUM_TEST_PG_PACKAGE)throw Error('Set CARMAZIUM_TEST_PG_PACKAGE to installed embedded-postgres 17 module; no automatic downloads');
 const {default:EmbeddedPostgres}=await import(pathToFileURL(path.resolve(process.env.CARMAZIUM_TEST_PG_PACKAGE)).href);
 const makeDb=(dir,port)=>new EmbeddedPostgres({databaseDir:dir,user:'qa',password:'synthetic_local_only',port,persistent:true,postgresFlags:['-h','127.0.0.1','-c','unix_socket_directories='],autoRehydrateSymlinks:true,onLog:()=>{},onError:()=>{}});
 const sourceDir=path.join(tmp,'source'),backupDir=path.join(tmp,'backup'),restoreDir=path.join(tmp,'restore');
 let server=makeDb(sourceDir,sourcePort), prisma;
 try{
  await server.initialise();await server.start();await server.createDatabase(dbName);
  execFileSync(process.execPath,[path.join(backend,'node_modules/prisma/build/index.js'),'db','push','--skip-generate'],{cwd:backend,env:{PATH:process.env.PATH,DATABASE_URL:url(sourcePort),DIRECT_URL:url(sourcePort)},stdio:'pipe'});
  prisma=new PrismaClient({datasources:{db:{url:url(sourcePort)}}});
  // Apply the exact additive production migration against the previous shape.
  await prisma.$executeRawUnsafe('ALTER TABLE listings DROP COLUMN \"partnerDisclosureVersion\", DROP COLUMN \"partnerDisclosureSha256\", DROP COLUMN \"partnerDisclosureChannel\"');
  await prisma.$executeRawUnsafe(fs.readFileSync(path.join(backend,'prisma/migrations/20261129195000_partner_disclosure_version/migration.sql'),'utf8'));
  const owner=await prisma.user.create({data:{email:'synthetic-recovery@invalid.example',passwordHash:'synthetic',role:'SELLER'}});
  const terms=new TermsService(prisma), accepted=await terms.accept(owner.id,{version:TERMS_VERSION,sha256:TERMS_SHA256,explicitAcceptance:true,channel:'ANDROID'});
  const now=Date.now(), fixedExpiry=new Date(now+3600000);
  const ids=[];
  for(let i=0;i<6;i++){
   const listing=await prisma.listing.create({data:{sellerId:owner.id,title:`Synthetic recovery ${i}`,slug:`synthetic-recovery-${i}`,price:1000,type:'AUCTION',status:'ACTIVE',images:[`https://assets.carmazium.com/auctions/synthetic-${i}.jpg`,'https://assets.carmazium.com/private/handover/excluded.jpg'],partnerDistributionAcceptedAt:new Date(now),partnerDisclosureVersion:i===5?null:PARTNER_DISCLOSURE.version,partnerDisclosureSha256:i===5?null:PARTNER_DISCLOSURE_SHA256,partnerDisclosureChannel:i===5?null:'WEB'}});
   ids.push(listing.id);
   await prisma.auction.create({data:{listingId:listing.id,startTime:new Date(now-60000),endTime:fixedExpiry,reservePrice:900,startingBid:700,minIncrement:25,status:'ACTIVE'}});
  }
  const conf={get:key=>({PARTNER_API_SIMPLEDMS_LISTING_IDS:ids.join(','),PARTNER_API_SIMPLEDMS_SHARE_IMAGES:'true',PARTNER_API_PUBLIC_IMAGE_HOSTS:'assets.carmazium.com'}[key])};
  const svc=p=>new SimpleDmsService(p,conf);
  const baseline=await svc(prisma).list(1,50);assert.equal(baseline.pagination.total,5);assert.equal(baseline.auctions.length,5);
  for(const a of baseline.auctions){assert.equal(a.images.length,1);assert(!JSON.stringify(a).includes('private/handover'));}
  const scopeService=raw=>new SimpleDmsService(prisma,{get:key=>key==='PARTNER_API_SIMPLEDMS_LISTING_IDS'?raw:conf.get(key)});
  for(const raw of [undefined,'','*',ids[0]+',invalid']) {
   const empty=scopeService(raw); assert.equal((await empty.list(1,50)).pagination.total,0);
   await assert.rejects(()=>empty.detail(baseline.auctions[0].id),/Live auction not found/);
  }
  const selected=baseline.auctions[0], excluded=baseline.auctions[1];
  const narrow=scopeService(selected.listingId);
  const narrowFeed=await narrow.list(1,50);assert.equal(narrowFeed.pagination.total,1);assert.equal(narrowFeed.auctions[0].id,selected.id);
  await assert.rejects(()=>narrow.detail(excluded.id),/Live auction not found/);
  const {SimpleDmsReferralService,signSimpleDmsLink}=require(path.join(backend,'src/partner-api/simpledms-referral.service.ts'));
  const syntheticKey='synthetic-only-referral-secret-at-least-32-characters';
  const referral=new SimpleDmsReferralService(prisma,{get:key=>({PARTNER_API_ENABLED:'true',PARTNER_API_SIMPLEDMS_ENABLED:'true',PARTNER_API_SIMPLEDMS_PRODUCTION_APPROVED:'true',PARTNER_API_SIMPLEDMS_REFERRALS_ENABLED:'true',PARTNER_API_REFERRAL_SIGNING_SECRET:syntheticKey,PARTNER_API_SIMPLEDMS_LISTING_IDS:selected.listingId}[key])});
  const linkExpiry=Date.now()+60000;
  await assert.rejects(()=>referral.visit(excluded.id,String(linkExpiry),signSimpleDmsLink(excluded.id,linkExpiry,syntheticKey)),/Live auction not found/);
  assert((await referral.visit(selected.id,String(linkExpiry),signSimpleDmsLink(selected.id,linkExpiry,syntheticKey))).includes(selected.id));
  const legacy=await prisma.auction.findUniqueOrThrow({where:{listingId:ids[5]}});
  await assert.rejects(()=>svc(prisma).detail(legacy.id),/Live auction not found/);
  assert.throws(()=>new SimpleDmsGuard({get:()=>undefined}).canActivate({}),/Not Found/);
  await terms.status(owner.id);assert.equal((await svc(prisma).list(1,50)).pagination.total,5,'Terms must not opt a legacy listing in');
  await prisma.$disconnect();prisma=null;await server.stop();
  fs.cpSync(sourceDir,backupDir,{recursive:true});const checksums=manifest(backupDir);verify(backupDir,checksums);
  await server.start();prisma=new PrismaClient({datasources:{db:{url:url(sourcePort)}}});
  // An external durable suppression/correction journal must survive an old DB
  // snapshot. The fixture simulates that journal, not a production implementation.
  const journal=[
   {id:ids[0],data:{partnerDistributionAcceptedAt:null}},
   {id:ids[1],data:{deletedAt:new Date(now).toISOString()}},
   {id:ids[2],auction:{endTime:new Date(now-1000).toISOString()}},
   {id:ids[3],data:{images:[]}},
   {id:ids[4],data:{status:'WITHDRAWN'}},
  ];
  const journalFile=path.join(tmp,'synthetic-suppression-journal.json');fs.writeFileSync(journalFile,JSON.stringify(journal),{mode:0o600});
  async function replay(p){
   const entries=JSON.parse(fs.readFileSync(journalFile,'utf8'));
   await p.$transaction(async tx=>{for(const entry of entries){if(entry.data)await tx.listing.update({where:{id:entry.id},data:entry.data});if(entry.auction)await tx.auction.update({where:{listingId:entry.id},data:entry.auction});}});
  }
  await replay(prisma);const beforeLoss=await svc(prisma).list(1,50);assert.equal(beforeLoss.pagination.total,1);assert.deepEqual(beforeLoss.auctions[0].images,[]);
  await prisma.$disconnect();prisma=null;await server.stop();
  verify(backupDir,checksums);fs.cpSync(backupDir,restoreDir,{recursive:true});verify(restoreDir,checksums);
  server=makeDb(restoreDir,restorePort);await server.start();prisma=new PrismaClient({datasources:{db:{url:url(restorePort)}}});
  const sourceProbe=new PrismaClient({datasources:{db:{url:url(sourcePort)}}});
  await assert.rejects(()=>sourceProbe.$connect());await sourceProbe.$disconnect();
  assert.equal((await svc(prisma).list(1,50)).pagination.total,5,'Old snapshot should demonstrate stale data before replay');
  // No HTTP server/partner credential is created. Only after replay do we
  // evaluate release eligibility; the recovered database stays loopback-only.
  await replay(prisma);await replay(prisma);
  const recovered=await svc(prisma).list(1,50);assert.equal(recovered.pagination.total,1);assert.deepEqual(recovered.auctions[0].images,[]);
  for(const row of baseline.auctions.filter(a=>a.listingId!==ids[3]))await assert.rejects(()=>svc(prisma).detail(row.id),/Live auction not found/);
  assert.equal(recovered.auctions[0].auction.endTime,fixedExpiry.toISOString(),'Restore must not reset expiry');
  const receipt=await prisma.termsAcceptance.findUniqueOrThrow({where:{id:accepted.acceptance.id}});
  assert.equal(receipt.acceptedAt.toISOString(),accepted.acceptance.acceptedAt.toISOString());assert.equal(receipt.documentSha256,TERMS_SHA256);
  // A tampered backup is rejected before another restore is attempted.
  const file=path.join(backupDir,checksums[0].path);fs.appendFileSync(file,'synthetic-corruption');assert.throws(()=>verify(backupDir,checksums),/Backup integrity mismatch/);
  // Account permission: execute the real retail-to-auction service against the
  // restored isolated database, then exercise the actual feed query and opt-out.
  const {ListingsService}=require(path.join(backend,'src/listings/listings.service.ts'));
  const {ACCOUNT_PARTNER_PERMISSION_VERSION,withdrawnPartnerPermission}=require(path.join(backend,'src/listings/account-partner-permission.ts'));
  const listings=new ListingsService(prisma,{incrementListings:async()=>{}},conf,{},
    {create:async()=>null},{markRetailLeadWon:async()=>null});
  const retail=await prisma.listing.create({data:{sellerId:owner.id,title:'Synthetic account permission vehicle',slug:'synthetic-account-permission',
    type:'CLASSIFIED',status:'ACTIVE',price:10000,images:Array(10).fill('https://assets.carmazium.com/auction.jpg'),
    vrm:'ZZ00SYN',make:'Synthetic',model:'Fixture',year:2020,mileage:20000,fuelType:'PETROL',transmission:'AUTOMATIC',bodyType:'HATCHBACK',
    location:'Birmingham',owners:'1',doors:5,seats:5,numberOfKeys:2,serviceHistory:'Full',mechanicalIssues:'None',electricalIssues:'None',
    description:'Synthetic fixture with complete vehicle information only.',condition:'GOOD',stolenRecovered:false,hasOutstandingFinance:false,isLegalRegisteredKeeper:true}});
  const linked=await listings.alsoAuction(retail.id,owner.id,{startTime:new Date().toISOString(),reservePrice:9000});
  const linkedRow=await prisma.listing.findUniqueOrThrow({where:{id:linked.linkedListingId}});
  assert.equal(linkedRow.partnerDisclosureVersion,ACCOUNT_PARTNER_PERMISSION_VERSION);
  assert.equal(linkedRow.partnerDisclosureSha256,TERMS_SHA256);
  assert.equal(linkedRow.partnerDistributionAcceptedAt.toISOString(),receipt.acceptedAt.toISOString());
  assert.equal(linkedRow.partnerDisclosureChannel,'ANDROID');
  assert.equal((await prisma.listing.findUniqueOrThrow({where:{id:retail.id}})).partnerDistributionAcceptedAt,null,'Original legacy source remains unchanged');
  await prisma.listing.update({where:{id:linkedRow.id},data:{status:'ACTIVE'}});
  await prisma.auction.update({where:{id:linked.auctionId},data:{status:'ACTIVE'}});
  await assert.rejects(()=>svc(prisma).detail(linked.auctionId),/Live auction not found/,'Account licence alone cannot pass the unapproved disclosure mechanism');
  ids.push(linkedRow.id);
  const approvedConf={get:key=>key==='PARTNER_API_SIMPLEDMS_ACCOUNT_TERMS_APPROVED'?'true':conf.get(key)};
  const approvedSvc=new SimpleDmsService(prisma,approvedConf);
  await assert.rejects(()=>approvedSvc.detail(linked.auctionId),/Live auction not found/,'Account-only records stay excluded even with the legacy approval flag');
  const acknowledgedAt=new Date();
  await listings.update(linkedRow.id,owner.id,{images:Array(10).fill('https://assets.carmazium.com/updated.jpg'),partnerDistributionAccepted:true,partnerDisclosureVersion:PARTNER_DISCLOSURE.version,partnerDisclosureSha256:PARTNER_DISCLOSURE_SHA256,partnerDisclosureChannel:'ANDROID'});
  const acknowledged=await prisma.listing.findUniqueOrThrow({where:{id:linkedRow.id}});
  assert.equal(acknowledged.partnerDisclosureVersion,PARTNER_DISCLOSURE.version);
  assert.notEqual((await prisma.listing.findUniqueOrThrow({where:{id:retail.id}})).partnerDisclosureVersion,PARTNER_DISCLOSURE.version,'Mirrored images do not manufacture the other listing acknowledgement');
  assert(acknowledged.partnerDistributionAcceptedAt>=acknowledgedAt);
  assert.equal((await approvedSvc.detail(linked.auctionId)).auction.id,linked.auctionId);
  // A legacy AUCTION/BASIC draft is repaired before publication. Its refreshed
  // timestamp must be used by the optimistic write guard.
  await prisma.listing.update({where:{id:linkedRow.id},data:{status:'DRAFT',badgeTier:'BASIC'}});
  await prisma.auction.update({where:{id:linked.auctionId},data:{status:'SCHEDULED'}});
  const publication=await listings.publishListing(linkedRow.id,owner.id);
  assert.equal(publication.pendingReview,true);
  const submitted=await prisma.listing.findUniqueOrThrow({where:{id:linkedRow.id}});
  assert.equal(submitted.badgeTier,'FREE');
  assert.equal(submitted.status,'PENDING_REVIEW');
  assert.equal(submitted.partnerDisclosureVersion,PARTNER_DISCLOSURE.version);
  assert.equal(submitted.partnerDistributionAcceptedAt.toISOString(),acknowledged.partnerDistributionAcceptedAt.toISOString(),'Publishing the same listing preserves its genuine acknowledgement');
  await prisma.listing.update({where:{id:linkedRow.id},data:{status:'ACTIVE'}});
  await prisma.auction.update({where:{id:linked.auctionId},data:{status:'ACTIVE'}});
  await listings.update(retail.id,owner.id,{partnerDistributionAccepted:false});
  await assert.rejects(()=>approvedSvc.detail(linked.auctionId),/Live auction not found/);
  const suppressed=await prisma.listing.findUniqueOrThrow({where:{id:linkedRow.id}});
  assert.equal(suppressed.partnerDisclosureVersion,withdrawnPartnerPermission().partnerDisclosureVersion);
  assert.equal(await prisma.termsAcceptance.count({where:{userId:owner.id,version:TERMS_VERSION}}),1,'No duplicate Terms receipt');
  console.log(JSON.stringify({status:'PASS',scope:'SYNTHETIC_ONLY_NOT_PRODUCTION_RECOVERY',postgresMajor:17,initialEligible:5,legacyExcluded:1,restoredBeforeReplay:5,eligibleAfterReplay:1,remainingImages:0,sourceUnavailableDuringRestore:true,photoCorrectionReplay:true,optOutDeletionWithdrawalExpiryReplay:true,originalExpiryPreserved:true,originalTermsReceiptPreserved:true,corruptedBackupRejected:true,accountDerivedLinkedAuctionVerified:true,accountDisclosureDefaultOffVerified:true,accountOnlyAlwaysExcluded:true,freshListingAcknowledgementVerified:true,controlledInventoryScopeVerified:true,badgeRepairPublicationVerified:true,linkedObjectionPropagated:true,partnerHttpServerStarted:false,customerDataUsed:false}));
 }finally{if(prisma)await prisma.$disconnect();await server.stop().catch(()=>{});fs.rmSync(tmp,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error.stack||String(error));process.exitCode=1});
