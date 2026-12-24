// Explicit local QA only. Actual Nest/auth/SQL; all fixture writes roll back.
// No AppModule, scheduler, Stripe, storage, email sender or production mutation.
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),{randomUUID}=require('node:crypto');
const backend=path.resolve(__dirname,'..'),req=createRequire(path.join(backend,'package.json'));
(async()=>{
 if(process.env.TRADE_TEAM_UI_QA!=='1')throw Error('Explicit team UI QA opt-in required');
 const url=new URL(process.env.DATABASE_URL||'');
 if(url.hostname!=='127.0.0.1'||url.port!=='5432'||url.pathname!=='/carmazium_damage_qa')throw Error('Disposable local QA database required');
 const allowed=(process.env.TRADE_TEAM_UI_EMAILS||'').split(',').map(x=>x.trim().toLowerCase());
 if(allowed.length!==2||allowed.some(x=>!x.includes('@'))||allowed[0]===allowed[1])throw Error('Two distinct authorised accounts required');
 const config={url:process.env.SUPABASE_URL,anon:process.env.SUPABASE_ANON_KEY};
 if(config.url!=='https://bwtnzmevjlowwronylxm.supabase.co'||!config.anon)throw Error('Existing authorised public configuration required');
 const native=process.env.TRADE_TEAM_UI_NATIVE==='1';
 const assets=process.env.TRADE_TEAM_UI_ASSETS;
 if(!native&&(!assets||!fs.existsSync(path.join(assets,'bundle.js'))))throw Error('Prepared isolated UI assets required');
 const origin='http://127.0.0.1:3107';
 process.env.PARTNER_AGREEMENT_ENFORCE='false';process.env.PARTNER_AGREEMENT_LEGAL_REVIEW_COMPLETE='false';
 req('reflect-metadata');
 const get=(p,n)=>require(path.join(backend,'dist',p))[n];
 const {Test}=req('@nestjs/testing'),{ValidationPipe}=req('@nestjs/common'),{ThrottlerModule}=req('@nestjs/throttler'),{createClient}=req('@supabase/supabase-js');
 const Prisma=get('prisma/prisma.service','PrismaService'),Auth=get('auth/auth.service','AuthService'),Team=get('services/trade-team.service','TradeTeamService'),Agreement=get('partner-agreement/partner-agreement.service','PartnerAgreementService');
 const Dealers=get('dealers/dealers.service','DealersService'),Receipt=get('dealers/purchase-receipt-pdf.service','PurchaseReceiptPdfService'),KycDocs=get('dealers/kyc-documents.service','KycDocumentsService');
 const db=new Prisma(),clients=new Set(),roles=new Map(),events=[],signIns=[];let app,finish,timer,result;
 const rollback=new Error('Owned UI fixture rollback');
 const stopped=new Promise(resolve=>{finish=resolve});
 process.once('SIGINT',()=>finish('interrupted'));process.once('SIGTERM',()=>finish('terminated'));
 try{
  if(await db.user.count({where:{email:{in:allowed}}}))throw Error('Preserve retained QA identities; clean fixture required');
  await db.$transaction(async tx=>{
   const sql=fs.readFileSync(path.join(backend,'prisma/manual-migrations/20260913_trade_exchange_team_roles.sql'),'utf8');
   for(let statement of sql.split(';')){statement=statement.replace(/--[^\n]*/g,'').trim();if(statement&&!/^(BEGIN|COMMIT|REVOKE)\b/i.test(statement))await tx.$executeRawUnsafe(statement);}
   await tx.$executeRawUnsafe('ALTER TABLE trade_service_team_permissions ADD COLUMN IF NOT EXISTS "staffUserId" text, ADD COLUMN IF NOT EXISTS "canView" boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS "canChat" boolean NOT NULL DEFAULT false');
   const users=[];for(const email of allowed)users.push(await tx.user.create({data:{email,passwordHash:'SYNTHETIC_QA',role:'DEALER',isEmailVerified:true}}));
   const [owner,staff]=users;
   const dealer=await tx.dealerProfile.create({data:{userId:owner.id,companyName:'Synthetic shared business - isolated QA',vatNumber:'SYNTHETIC-'+randomUUID(),businessAddress:'Synthetic address',isVerified:true}});
   const kyc=await tx.dealerKyc.create({data:{dealerProfileId:dealer.id,status:'APPROVED',companyHouseName:dealer.companyName,representativeName:'Synthetic Owner',representativePosition:'Director',vatNumber:dealer.vatNumber,companyRegistrationNumber:'SYNTHETIC',personOfSignificantControl:'SYNTHETIC',directorName:'Synthetic',businessWebsite:'https://example.invalid',businessRegisteredAddress:'Synthetic'}});
   const member=await tx.dealerStaff.create({data:{userId:staff.id,dealerProfileId:dealer.id,role:'SALES_AGENT',isActive:true}});
   const client=new Proxy(tx,{get(target,key){return key==='onModuleDestroy'?async()=>{}:Reflect.get(target,key)}});
   const auth=new Auth(client,{}),team=new Team(client,{create:async()=>({})});
   const mod=await Test.createTestingModule({imports:[ThrottlerModule.forRoot([{ttl:60000,limit:1000}])],controllers:[get('services/trade-team.controller','TradeTeamController'),...(native?[get('dealers/dealers.controller','DealersController')]:[])],providers:[...(native?[{provide:Dealers,useValue:new Dealers(client,{}, {create:async()=>({})},{get:()=>undefined})},{provide:Receipt,useValue:{}},{provide:KycDocs,useValue:{}}]:[]),{provide:Prisma,useValue:client},{provide:Auth,useValue:auth},{provide:Team,useValue:team},{provide:Agreement,useValue:new Agreement(client)}]}).compile();
   app=mod.createNestApplication({logger:false});
   app.use(req('express').json({limit:'16kb'}));
   app.use((r,s,next)=>{if(r.path.startsWith('/dealers')&&(r.path!=='/dealers/staff'||r.method!=='GET'))return s.status(403).json({message:'Only staff-list reads are available in this isolated host'});next()});
   app.use((r,s,next)=>{if(r.headers.origin&&r.headers.origin!==origin)return s.status(403).end();s.set('Cache-Control','no-store');next()});
   app.use((r,s,next)=>{if(r.path.startsWith('/services/team')||r.path==='/dealers/staff')s.once('finish',()=>events.push({method:r.method,path:r.path,status:s.statusCode,actor:roles.get(r.headers.authorization?.replace(/^Bearer /,''))||'unknown'}));next()});
   app.use(get('dealers/dealer-workspace-context','dealerWorkspaceMiddleware'));
   app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true,transformOptions:{enableImplicitConversion:true}}));
   let attempts=0;
   app.use('/qa/login',async(r,s)=>{
    try{
     if(r.method!=='POST'||!allowed.includes(r.body?.email?.toLowerCase())||++attempts>6)return s.status(403).json({message:'Authorised QA accounts only'});
     const c=createClient(config.url,config.anon,{auth:{persistSession:false,autoRefreshToken:false}});
     const {data,error}=await c.auth.signInWithPassword({email:r.body.email,password:r.body.password});r.body.password='';
     if(error||!data.session||!data.user.email_confirmed_at)return s.status(401).json({message:'Existing-account sign-in failed'});
     clients.add(c);const role=data.user.email.toLowerCase()===allowed[0]?'owner':'staff';roles.set(data.session.access_token,role);signIns.push(role);s.json({access_token:data.session.access_token});
     console.log('Actual authorised UI sign-in succeeded');
    }catch{s.status(500).json({message:'QA sign-in unavailable'})}
   });
   const actor=async r=>{const token=r.headers.authorization?.replace(/^Bearer /,'');return token?auth.verifySupabaseToken(token):null};
   app.use('/qa/bootstrap',async(r,s)=>{const user=await actor(r);if(!user)return s.status(401).end();s.json({businessId:dealer.id,role:user.id===owner.id?'owner':'staff',staff:[{id:member.id,role:'SALES_AGENT',user:{id:staff.id,email:staff.email,firstName:'Synthetic',lastName:'Staff'}}]})});
   app.use('/qa/evidence',async(r,s)=>{
    if((await actor(r))?.id!==owner.id)return s.status(403).end();
    const provider=await tx.contractorProfile.findUnique({where:{userId:owner.id},include:{capabilities:true}});
    const permissions=await tx.$queryRawUnsafe('SELECT "deliveryEnabled","inspectionEnabled","canView","canChat","canQuote","canManage","canComplete" FROM trade_service_team_permissions WHERE "dealerProfileId"=$1',dealer.id);
    result={verifiedAt:new Date().toISOString(),signIns,events,authentication:'Actual existing Supabase account sign-in and application bearer guard',ui:native?'Actual native DealerTeamScreen and servicesApi; isolated login/HTTP adapter and header stubs':'Actual web TradeExchangeTeamAccess component; isolated login and HTTP adapter',capabilities:provider?.capabilities.map(c=>({serviceType:c.serviceType,status:c.status})),permissions,oneSharedProfile:await tx.contractorProfile.count({where:{userId:owner.id}})===1,staffHasNoProvider:await tx.contractorProfile.count({where:{userId:staff.id}})===0,kycUnchanged:JSON.stringify(await tx.dealerKyc.findUnique({where:{id:kyc.id}}))===JSON.stringify(kyc),productionChanged:false,notifications:'Suppressed',limits:['Business identity, KYC, membership and eligibility are synthetic local projections','No document verification, administrator approval, payment, completion or physical-device acceptance']};
    s.json(result);
   });
   app.use('/qa/finish',async(r,s)=>{if(r.method!=='POST'||(await actor(r))?.id!==owner.id)return s.status(403).end();s.json({ok:true});finish('completed')});
   app.use((r,s,next)=>{if(native||r.method!=='GET')return next();const file=r.path==='/'?'index.html':r.path==='/bundle.js'?'bundle.js':r.path==='/style.css'?'style.css':null;if(!file)return next();s.sendFile(path.join(assets,file))});
   await app.listen(3107,'127.0.0.1');
   timer=setTimeout(()=>finish('timed out'),12*60000);
   console.log(JSON.stringify({ready:true,port:3107,transaction:'will roll back',productionChanged:false}));
   const reason=await stopped;if(reason!=='completed')result=undefined;
   await app.close();app=null;
   throw rollback;
  },{timeout:13*60000});
 }catch(e){if(e!==rollback)throw e}
 finally{
  clearTimeout(timer);
  let signoutFailed=false;
  for(const c of clients){try{const {error}=await c.auth.signOut({scope:'local'});if(error)signoutFailed=true}catch{signoutFailed=true}}
  if(app)await app.close();
  const remaining=await db.user.count({where:{email:{in:allowed}}});await db.$disconnect();
  if(remaining)throw Error('Rollback could not be verified');
  if(signoutFailed)throw Error('Temporary session local sign-out failed');
  if(result&&process.env.TRADE_TEAM_UI_EVIDENCE)fs.writeFileSync(process.env.TRADE_TEAM_UI_EVIDENCE,JSON.stringify({...result,rollbackVerified:true,temporarySessionsSignedOut:true},null,2)+'\n');
  console.log('Owned UI transaction rolled back and temporary sessions signed out');
 }
})().catch(e=>{const safe=['Explicit team UI QA opt-in required','Disposable local QA database required','Two distinct authorised accounts required','Existing authorised public configuration required','Prepared isolated UI assets required'];console.error('Isolated team UI host failed: '+(safe.includes(e.message)?e.message:e.name));process.exitCode=1});
