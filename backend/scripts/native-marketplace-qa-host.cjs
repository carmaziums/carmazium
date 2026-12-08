// Opt-in isolated HTTP host: real controllers/auth/database, synthetic road adapter.
// Never imports AppModule, schedulers, outbound messaging or live payment providers.
const {createRequire}=require('module'),path=require('path');
const backend=path.resolve(__dirname,'..'),req=createRequire(path.join(backend,'package.json'));
(async()=>{
 if(process.env.TRADE_NATIVE_HTTP_QA!=='1')throw Error('Explicit local native QA opt-in required');
 const url=new URL(process.env.DATABASE_URL||'');
 const database='carmazium_native_marketplace_qa';
 if(url.hostname!=='127.0.0.1'||url.port!=='5432'||url.pathname!=='/'+database)throw Error('Separate local native QA database required');
 const config={url:process.env.SUPABASE_URL,anon:process.env.SUPABASE_ANON_KEY};
 if(config.url!=='https://bwtnzmevjlowwronylxm.supabase.co'||!config.anon)throw Error('Existing authorised public Supabase configuration required');
 const allowed=(process.env.TRADE_NATIVE_QA_EMAILS||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
 if(!allowed.length)throw Error('Explicit existing-account allowlist required');
 process.env.DATABASE_URL=url.toString();process.env.SUPABASE_URL=config.url;process.env.SUPABASE_ANON_KEY=config.anon;
 process.env.PARTNER_AGREEMENT_ENFORCE='false';process.env.PARTNER_AGREEMENT_LEGAL_REVIEW_COMPLETE='false';
 req('reflect-metadata');const dist=path.join(backend,'dist')+path.sep;
 const get=(p,n)=>require(dist+p)[n];
 const {Test}=req('@nestjs/testing'),{ValidationPipe}=req('@nestjs/common'),{ThrottlerModule}=req('@nestjs/throttler');
 const PrismaService=get('prisma/prisma.service','PrismaService'),AuthService=get('auth/auth.service','AuthService');
 const Catalogue=get('services/marketplace-catalogue.service','MarketplaceCatalogueService'),Reservations=get('services/marketplace-reservations.service','MarketplaceReservationsService'),Bookings=get('services/marketplace-bookings.service','MarketplaceBookingsService');
 const Profiles=get('profiles/profiles.service','ProfilesService'),Agreement=get('partner-agreement/partner-agreement.service','PartnerAgreementService');
 const db=new PrismaService();await db.$connect();
 const baseline={jobs:await db.serviceJob.count(),quotations:await db.marketplaceQuotationSnapshot.count(),holds:await db.marketplaceCapacityHold.count()};
 const flags={get:key=>['TRADEXCHANGE_MARKETPLACE_ENABLED','TRADEXCHANGE_CAPACITY_HOLDS_ENABLED','TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED','TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED'].includes(key)?'true':undefined};
 const catalogue=new Catalogue(db,flags);
 const syntheticRoute=(precision)=>({distanceMillimetres:precision==='ADDRESS_ESTIMATE'?80467200:77248512,attribution:'Synthetic local QA route; no real road acceptance',precision});
 catalogue.routing={postcodeRoute:async()=>syntheticRoute('POSTCODE_ESTIMATE'),addressRoute:async()=>syntheticRoute('ADDRESS_ESTIMATE'),verifyAddress:async()=>({attribution:'Synthetic local QA property'})};
 const reservations=new Reservations(db,flags,catalogue),bookings=new Bookings(db,flags,catalogue,reservations,{isStripeInTestMode:()=>false},{});
 const auth=new AuthService(db,{});
 const module=await Test.createTestingModule({
  imports:[ThrottlerModule.forRoot([{ttl:60000,limit:1000}])],
  controllers:[get('services/marketplace-catalogue.controller','MarketplaceCatalogueController'),get('profiles/profiles.controller','ProfilesController')],
  providers:[{provide:PrismaService,useValue:db},{provide:AuthService,useValue:auth},{provide:Catalogue,useValue:catalogue},{provide:Reservations,useValue:reservations},{provide:Bookings,useValue:bookings},{provide:Profiles,useValue:new Profiles(db)},{provide:Agreement,useValue:new Agreement(db)}]
 }).compile();
 const app=module.createNestApplication({logger:false});app.enableCors({origin:false});app.useGlobalPipes(new ValidationPipe({whitelist:true,transform:true}));
 const express=req('express');app.use(express.json({limit:'16kb'}));
 const clients=new Map(),{createClient}=req('@supabase/supabase-js');
 app.use('/qa/login',async(request,response)=>{
  try{if(request.method!=='POST'||!allowed.includes(request.body?.email?.toLowerCase()))return response.status(403).json({message:'Authorised QA accounts only'});
   if(!await db.user.findUnique({where:{email:request.body.email.toLowerCase()},select:{id:true}}))return response.status(403).json({message:'Existing local QA account required'});
   const client=createClient(config.url,config.anon,{auth:{persistSession:false,autoRefreshToken:false}}),{data,error}=await client.auth.signInWithPassword({email:request.body.email,password:request.body.password});
   request.body.password='';if(error||!data.session)return response.status(401).json({message:'Existing-account sign-in failed'});
   clients.set(data.user.id,client);response.json({user:{id:data.user.id},access_token:data.session.access_token});console.log('Actual authorised Supabase login succeeded');
  }catch{response.status(500).json({message:'QA sign-in unavailable'});}
 });
 app.use('/qa/logout',async(request,response)=>{const token=request.headers.authorization?.replace(/^Bearer /,'');const user=token?await auth.verifySupabaseToken(token):null;if(!user)return response.status(401).end();const ended=await fetch(config.url+'/auth/v1/logout?scope=local',{method:'POST',headers:{apikey:config.anon,Authorization:'Bearer '+token}});clients.delete(user.id);response.status(ended.ok?200:502).json({ok:ended.ok});});
 const started=new Date();
 app.use('/qa/evidence',async(request,response)=>{const token=request.headers.authorization?.replace(/^Bearer /,'');const user=token?await auth.verifySupabaseToken(token):null;if(!user)return response.status(401).end();const rows=await db.marketplaceBooking.findMany({where:{createdAt:{gte:started},job:{customerId:user.id}},include:{job:true,hold:{include:{quotation:true}}}});response.json({database,baseline,scope:'Real authenticated HTTP and local PostgreSQL; synthetic eligibility and road routes; no payments',bookings:rows.map(b=>({jobId:b.jobId,customerId:b.job.customerId,status:b.job.status,grossPence:b.job.agreedAmountPence,quotationId:b.hold.quotationId,precision:b.hold.quotation.details.precision,category:b.hold.quotation.snapshot.serviceCategory,completionPolicyVersion:b.completionPolicyVersion}))});});
 await app.listen(3106,'127.0.0.1');
 console.log(JSON.stringify({ready:true,port:3106,database,baseline,paymentsEnabled:false,syntheticRouting:true}));
 process.on('SIGINT',async()=>{for(const client of clients.values())await client.auth.signOut({scope:'local'});await app.close();await db.$disconnect();process.exit(0);});
})().catch(e=>{console.error('Isolated host failed: '+e.name+': '+String(e.message).replace(/postgres(?:ql)?:\/\/[^\s]+/g,'[redacted]'));process.exitCode=1;});
