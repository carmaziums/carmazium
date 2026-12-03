#!/usr/bin/env node
// Disposable local PostgreSQL only. No production configuration or customer data.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process'),{pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'../..'),backend=path.join(root,'backend');
require(path.join(backend,'node_modules/ts-node')).register({project:path.join(backend,'tsconfig.json'),transpileOnly:true});
const {PrismaClient}=require(path.join(backend,'node_modules/@prisma/client'));
const {TermsService,TERMS_VERSION,TERMS_SHA256}=require(path.join(backend,'src/terms/terms.service'));
const {ACCOUNT_PARTNER_NOTICE:N,ACCOUNT_PARTNER_NOTICE_SHA256:H,ACCOUNT_NOTICE_APPROVAL_FLAG:F}=require(path.join(backend,'src/terms/account-partner-notice'));
const {accountPartnerPermission}=require(path.join(backend,'src/listings/account-partner-permission'));
const {SimpleDmsService}=require(path.join(backend,'src/partner-api/simpledms.service'));
const {ListingsService}=require(path.join(backend,'src/listings/listings.service'));
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'simpledms-account-synthetic-'));
const url='postgresql://qa:synthetic_only@127.0.0.1:55435/simpledms_account_synthetic?schema=public';
async function main(){
 if(!process.env.CARMAZIUM_TEST_PG_PACKAGE)throw Error('Explicit installed disposable PG package required');
 const {default:EmbeddedPostgres}=await import(pathToFileURL(path.resolve(process.env.CARMAZIUM_TEST_PG_PACKAGE)).href);
 const server=new EmbeddedPostgres({databaseDir:path.join(tmp,'db'),user:'qa',password:'synthetic_only',port:55435,persistent:false,postgresFlags:['-h','127.0.0.1','-c','unix_socket_directories='],autoRehydrateSymlinks:true,onLog:()=>{},onError:()=>{}});
 let db,sql;
 try{
  await server.initialise();await server.start();await server.createDatabase('simpledms_account_synthetic');
  execFileSync(process.execPath,[path.join(backend,'node_modules/prisma/build/index.js'),'db','push','--skip-generate'],{cwd:backend,env:{PATH:process.env.PATH,DATABASE_URL:url,DIRECT_URL:url},stdio:'pipe'});
  db=new PrismaClient({datasources:{db:{url}}});
  // Recreate pre-migration shape and execute the exact checked-in migration.
  await db.$executeRawUnsafe('ALTER TABLE listings DROP COLUMN "partnerAccountNoticeId", DROP COLUMN "partnerPermissionDerivedAt", DROP COLUMN "partnerPermissionDerivedBy"');
  await db.$executeRawUnsafe('DROP TABLE account_partner_notices');
  sql=server.getPgClient('simpledms_account_synthetic','127.0.0.1');await sql.connect();
  await sql.query('CREATE ROLE anon; CREATE ROLE authenticated; GRANT SELECT,INSERT,UPDATE ON listings TO anon,authenticated');
  await sql.query(fs.readFileSync(path.join(backend,'prisma/migrations/20261203170000_account_partner_notice/migration.sql'),'utf8'));
  const seller=await db.user.create({data:{email:'notice-seller@invalid.example',passwordHash:'synthetic',role:'SELLER'}});
  const other=await db.user.create({data:{email:'notice-other@invalid.example',passwordHash:'synthetic',role:'SELLER'}});
  const admin=await db.user.create({data:{email:'notice-admin@invalid.example',passwordHash:'synthetic',role:'ADMIN'}});
  const config={get:k=>k===F?'true':k==='SUPABASE_URL'?'https://synthetic.supabase.co':undefined};const terms=new TermsService(db,config);
  const body={version:TERMS_VERSION,sha256:TERMS_SHA256,explicitAcceptance:true,channel:'WEB',accountNotice:{version:N.version,sha256:H,acknowledged:true}};
  await Promise.all(Array.from({length:5},()=>terms.accept(seller.id,body)));
  const original=await db.accountPartnerNotice.findUniqueOrThrow({where:{userId_version:{userId:seller.id,version:N.version}}});
  const originalTerms=await db.termsAcceptance.findUniqueOrThrow({where:{userId_version:{userId:seller.id,version:TERMS_VERSION}}});
  await terms.accept(seller.id,{...body,channel:'ANDROID'});
  assert.deepEqual(await db.accountPartnerNotice.findUniqueOrThrow({where:{id:original.id}}),original);
  assert.equal(await db.accountPartnerNotice.count(),1);
  assert.equal((await terms.status(other.id)).accountNotice.accepted,false);
  const ids=[];
  const fixture={sellerId:seller.id,title:'Synthetic notice fixture',price:10000,images:Array(10).fill('https://assets.carmazium.com/auction.jpg'),type:'AUCTION',status:'ACTIVE',isLegalRegisteredKeeper:true,isDepartedSale:false,notOwnerRelationship:null,vrm:'ZZ00SYN',make:'Synthetic',model:'Fixture',year:2020,mileage:20000,fuelType:'PETROL',transmission:'AUTOMATIC',bodyType:'HATCHBACK',location:'Birmingham',owners:'1',doors:5,seats:5,numberOfKeys:2,serviceHistory:'Full',mechanicalIssues:'None',electricalIssues:'None',description:'Synthetic complete vehicle information only.',condition:'GOOD',stolenRecovered:false,hasOutstandingFinance:false};
  async function create(actor=seller.id,source,clone=false){const evidence=await accountPartnerPermission(db,seller.id,actor,{},source,new Date(),clone);const listing=await db.listing.create({data:{...fixture,...evidence,slug:'notice-fixture-'+ids.length}});ids.push(listing.id);await db.auction.create({data:{listingId:listing.id,startTime:new Date(Date.now()-60000),endTime:new Date(Date.now()+3600000),reservePrice:5000,startingBid:1000,minIncrement:100,status:'ACTIVE'}});return listing;}
  const listing=await create();const relist=await create(admin.id,listing,true);
  assert.equal(relist.partnerPermissionDerivedBy,admin.id);assert.equal(relist.partnerAccountNoticeId,original.id);assert.equal(relist.partnerDistributionAcceptedAt.toISOString(),original.acceptedAt.toISOString());
  const feed=approved=>new SimpleDmsService(db,{get:k=>k===F?(approved?'true':'false'):k==='PARTNER_API_SIMPLEDMS_LISTING_IDS'?ids.join(','):undefined});
  assert.equal((await feed(false).list(1,50)).pagination.total,0);
  assert.equal((await feed(true).list(1,50)).pagination.total,2);
  // Actual conversion and publication paths, not just helper mocks.
  const listings=new ListingsService(db,{incrementListings:async()=>{}},config,{}, {create:async()=>null},{markRetailLeadWon:async()=>null});
  // Website, native and Quick List use this same authenticated creation service.
  listings.geocodeLocation=async()=>null;listings.backfillRetailMotOnView=()=>{};
  for(const [channel,vrm] of [['WEB','ZZ01SYN'],['ANDROID','ZZ02SYN'],['IOS','ZZ03SYN'],['QUICK_LIST','ZZ04SYN']]){
   const draft=await listings.create({...fixture,vrm,title:'Synthetic '+channel,listingType:'AUCTION',status:'DRAFT',
    images:Array(10).fill('https://synthetic.supabase.co/storage/v1/object/public/listings/'+seller.id+'/fixture.jpg')},seller.id);
   assert.equal(draft.partnerAccountNoticeId,original.id,channel+' creation must reuse account receipt');
  }
  const {AdminService}=require(path.join(backend,'src/admin/admin.service'));
  const adminService=new AdminService(db,{},{},{},{create:async()=>null},{},{},{});
  const adminDraft=await db.listing.create({data:{...fixture,vrm:'ZZ05SYN',slug:'notice-admin-relist',status:'DRAFT'}});
  await adminService.relistDraftAsAuction(adminDraft.id,admin.id);
  const adminResult=await db.listing.findUniqueOrThrow({where:{id:adminDraft.id}});
  assert.equal(adminResult.partnerAccountNoticeId,original.id);assert.equal(adminResult.partnerPermissionDerivedBy,admin.id);
  assert.equal(await db.analyticsEvent.count({where:{type:'admin_draft_auction_relist',userId:admin.id}}),1);
  const withdrawnRetail=await db.listing.create({data:{...fixture,vrm:'ZZ06SYN',slug:'notice-seller-relist',type:'CLASSIFIED',status:'WITHDRAWN'}});
  await listings.updateStatus(withdrawnRetail.id,seller.id,'ACTIVE');
  assert.equal((await db.listing.findUniqueOrThrow({where:{id:withdrawnRetail.id}})).partnerAccountNoticeId,original.id);
  const retail=await db.listing.create({data:{...fixture,type:'CLASSIFIED',slug:'notice-retail-source'}});
  const linked=await listings.alsoAuction(retail.id,seller.id,{startTime:new Date().toISOString(),reservePrice:9000});
  const linkedRow=await db.listing.findUniqueOrThrow({where:{id:linked.linkedListingId}});
  assert.equal(linkedRow.partnerAccountNoticeId,original.id);
  assert.equal((await db.listing.findUniqueOrThrow({where:{id:retail.id}})).partnerAccountNoticeId,null,'No blanket legacy backfill');
  await listings.publishListing(linkedRow.id,seller.id);
  assert.equal((await db.listing.findUniqueOrThrow({where:{id:linkedRow.id}})).partnerAccountNoticeId,original.id);
  // Foreign-key binding prevents using another seller's receipt.
  await assert.rejects(()=>db.listing.update({where:{id:listing.id},data:{sellerId:other.id}}));
  for(const data of [{isLegalRegisteredKeeper:false},{isDepartedSale:true},{notOwnerRelationship:'unresolved'}]){
   await db.listing.update({where:{id:listing.id},data});assert.equal((await feed(true).list(1,50)).pagination.total,1);
   await db.listing.update({where:{id:listing.id},data:{isLegalRegisteredKeeper:true,isDepartedSale:false,notOwnerRelationship:null}});
  }
  for(const role of ['anon','authenticated']){
   const run=sql=>db.$transaction(async tx=>{await tx.$executeRawUnsafe('SET LOCAL ROLE '+role);return tx.$queryRawUnsafe(sql)});
   await assert.rejects(()=>run('SELECT * FROM account_partner_notices'));
   await assert.rejects(()=>run('SELECT "partnerAccountNoticeId" FROM listings'));
   await assert.rejects(()=>run('UPDATE listings SET "partnerAccountNoticeId"=NULL, "partnerPermissionDerivedAt"=NULL, "partnerPermissionDerivedBy"=NULL'));
  }
  await terms.withdrawAccountNotice(seller.id);
  const withdrawal=(await db.accountPartnerNotice.findUniqueOrThrow({where:{id:original.id}})).withdrawnAt;
  await terms.withdrawAccountNotice(seller.id);assert.equal((await db.accountPartnerNotice.findUniqueOrThrow({where:{id:original.id}})).withdrawnAt.toISOString(),withdrawal.toISOString());
  assert.equal((await feed(true).list(1,50)).pagination.total,0);
  assert.equal((await terms.accept(seller.id,body)).accountNoticeAccepted,false);
  assert.deepEqual(await db.termsAcceptance.findUniqueOrThrow({where:{id:originalTerms.id}}),originalTerms);
  console.log(JSON.stringify({status:'PASS',scope:'DISPOSABLE_SYNTHETIC_POSTGRES_17',migration:true,concurrentIdempotency:true,accountIsolation:true,defaultOff:true,adminActor:true,sellerReceiptForeignKey:true,sharedCreationService:true,actualAdminRelist:true,sellerRelist:true,conversionAndPublication:true,noLegacyBackfill:true,onBehalfExcluded:true,clientReadWriteDenied:true,withdrawalAcrossListings:true,originalTermsClockPreserved:true,customerDataUsed:false}));
 }finally{if(sql)await sql.end();if(db)await db.$disconnect();await server.stop();fs.rmSync(tmp,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
