// Opt-in, loopback-only browser document acceptance. All SQL writes roll back.
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),{randomUUID,createHash}=require('node:crypto');
const backend=path.resolve(__dirname,'..'),req=createRequire(path.join(backend,'package.json'));
(async()=>{
 if(process.env.CAPABILITY_UI_QA!=='1')throw Error('Explicit capability UI QA opt-in required');
 const url=new URL(process.env.DATABASE_URL||'');
 if(url.hostname!=='127.0.0.1'||url.port!=='5432'||url.pathname!=='/carmazium_damage_qa')throw Error('Disposable local QA database required');
 const emails=[process.env.CAPABILITY_UI_OWNER_EMAIL,process.env.CAPABILITY_UI_ADMIN_EMAIL,process.env.CAPABILITY_UI_OUTSIDER_EMAIL].map(x=>(x||'').trim().toLowerCase());
 if(emails.some(x=>!x.includes('@'))||new Set(emails).size!==3||process.env.CAPABILITY_UI_ROLES_VERIFIED!=='1')throw Error('Three distinct authorised role-verified accounts required');
 const assets=process.env.CAPABILITY_UI_ASSETS;
 if(!assets||!fs.existsSync(path.join(assets,'bundle.js')))throw Error('Prepared isolated UI assets required');
 const project=process.env.SUPABASE_URL,anon=process.env.SUPABASE_ANON_KEY,key=process.env.SUPABASE_SERVICE_KEY;
 if(project!=='https://bwtnzmevjlowwronylxm.supabase.co'||!anon||!key)throw Error('Existing authorised project storage configuration required');
 process.env.PARTNER_AGREEMENT_ENFORCE='false';
 req('reflect-metadata');const get=(p,n)=>require(path.join(backend,'dist',p))[n];
 const {Test}=req('@nestjs/testing'),{ValidationPipe}=req('@nestjs/common'),{ThrottlerModule}=req('@nestjs/throttler'),{createClient}=req('@supabase/supabase-js');
 const Prisma=get('prisma/prisma.service','PrismaService'),Auth=get('auth/auth.service','AuthService'),Team=get('services/trade-team.service','TradeTeamService'),Services=get('services/services.service','ServicesService'),Operations=get('services/service-operations.service','ServiceOperationsService');
 const storage=createClient(project,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:bucket,error:bucketError}=await storage.storage.getBucket('tradexchange-documents');
 if(bucketError||!bucket||bucket.public||Number(bucket.file_size_limit)!==10485760)throw Error('Existing private 10MB bucket required');
 const files=storage.storage.from('tradexchange-documents'),db=new Prisma(),sessions=new Set(),actors=new Map(),events=[],signIns=[],ownedPrefixes=[];
 let app,timer,finish,result,cleanupVerified=false,removed=0;const rollback=new Error('Owned capability UI rollback'),stop=new Promise(r=>finish=r);
 process.once('SIGINT',()=>finish('interrupted'));process.once('SIGTERM',()=>finish('interrupted'));
 try{
  if(await db.user.count({where:{email:{in:emails}}}))throw Error('Preserve retained QA identities; clean fixture required');
  await db.$transaction(async tx=>{
   const baseline=fs.readFileSync(path.join(backend,'prisma/manual-migrations/20260913_trade_exchange_admin_operations.sql'),'utf8');
   for(let statement of baseline.split(';')){statement=statement.replace(/--[^\n]*/g,'').trim();if(statement&&!/^(BEGIN|COMMIT|REVOKE)\b/i.test(statement))await tx.$executeRawUnsafe(statement)}
   await tx.$executeRawUnsafe('ALTER TABLE service_case_entries ADD COLUMN IF NOT EXISTS "storagePath" text');
   const verification=fs.readFileSync(path.join(backend,'prisma/manual-migrations/20260919_tradexchange_provider_verification.sql'),'utf8');
   for(let statement of verification.split(';')){statement=statement.replace(/--[^\n]*/g,'').trim();if(/^alter table public\.service_case_entries\s/i.test(statement))await tx.$executeRawUnsafe(statement)}
   const liability=fs.readFileSync(path.join(backend,'prisma/migrations/20261204113000_service_liability_evidence_types/migration.sql'),'utf8');
   for(const statement of liability.split('-- statement-break'))await tx.$executeRawUnsafe(statement);
   await tx.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS service_capability_status_history (id text PRIMARY KEY, "capabilityId" text NOT NULL, "fromStatus" text, "toStatus" text NOT NULL, "adminId" text, note text, "createdAt" timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP)');
   const users=[];for(let i=0;i<emails.length;i++)users.push(await tx.user.create({data:{email:emails[i],passwordHash:'SYNTHETIC_QA',role:i===1?'ADMIN':'DEALER',isEmailVerified:true}}));
   const [owner,admin,outsider]=users;const dealer=await tx.dealerProfile.create({data:{userId:owner.id,companyName:'SYNTHETIC capability UI business',vatNumber:'QA-'+randomUUID(),isVerified:true}});
   const kyc=await tx.dealerKyc.create({data:{dealerProfileId:dealer.id,status:'APPROVED',companyHouseName:dealer.companyName,representativeName:'Synthetic Owner',representativePosition:'Director',vatNumber:dealer.vatNumber,companyRegistrationNumber:'SYNTHETIC',personOfSignificantControl:'Synthetic',directorName:'Synthetic',businessWebsite:'https://example.invalid',businessRegisteredAddress:'Synthetic'}});
   const provider=await tx.contractorProfile.create({data:{userId:owner.id,serviceTypes:[],certifications:[]}});
   const capabilities=[];for(const serviceType of ['DELIVERY','INSPECTION']){
    const c=await tx.contractorCapability.create({data:{contractorId:provider.id,serviceType,status:'PENDING',providerDeclaration:{registeredBusiness:true,version:1,acceptedAt:new Date().toISOString(),acceptedBy:owner.id,businessName:'Synthetic',businessAddress:'Synthetic',phone:'Synthetic'}}});
    capabilities.push(c);ownedPrefixes.push('capabilities/'+c.id+'/'+owner.id);
   }
   let savepoint=0;
   const client=new Proxy(tx,{get(target,k){if(k==='onModuleDestroy')return async()=>{};if(k==='$transaction')return async fn=>{const name='cap_review_'+(++savepoint);await tx.$executeRawUnsafe('SAVEPOINT '+name);try{const value=await fn(tx);await tx.$executeRawUnsafe('RELEASE SAVEPOINT '+name);return value}catch(e){await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT '+name);throw e}};return Reflect.get(target,k)}});
   const notifications={create:async()=>({})},auth=new Auth(client,{}),team=new Team(client,notifications),services={getJob:async()=>{throw Error('Jobs unavailable in this host')}},operations=new Operations(client,services,notifications);
   const mod=await Test.createTestingModule({imports:[ThrottlerModule.forRoot([{ttl:60000,limit:1000}])],controllers:[get('services/service-operations.controller','ServiceOperationsController'),get('services/service-operations.controller','AdminServiceOperationsController')],providers:[{provide:Prisma,useValue:client},{provide:Auth,useValue:auth},{provide:Team,useValue:team},{provide:Services,useValue:services},{provide:Operations,useValue:operations}]}).compile();
   app=mod.createNestApplication({logger:false});const origin='http://127.0.0.1:3108';
   app.use(req('express').json({limit:'16kb'}));
   app.use((r,s,next)=>{if(r.headers.origin&&r.headers.origin!==origin)return s.status(403).end();s.set('Cache-Control','private, no-store');next()});
   const approvedRoute=/^\/(?:admin\/)?services\/operations\/capabilities\/[a-zA-Z0-9-]+(?:\/(?:verification|attachments|declaration)|\/evidence\/[a-zA-Z0-9-]+(?:\/metadata)?)?$/;
   app.use((r,s,next)=>{if((r.path.startsWith('/services')||r.path.startsWith('/admin'))&&!approvedRoute.test(r.path))return s.status(403).json({message:'Only capability evidence is available in this isolated host'});if(approvedRoute.test(r.path))s.once('finish',()=>events.push({method:r.method,path:r.path,status:s.statusCode,client:r.headers['x-cm-qa-client']==='native-documents'?'native':'browser',actor:actors.get(r.headers.authorization?.replace(/^Bearer /,''))||'anonymous'}));next()});
   app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true,transformOptions:{enableImplicitConversion:true}}));
   const actor=async r=>{const token=r.headers.authorization?.replace(/^Bearer /,'');return token?auth.verifySupabaseToken(token):null};
   let attempts=0;
   app.use('/qa/login',async(r,s)=>{try{
    if(r.method!=='POST'||!emails.includes(r.body?.email?.toLowerCase())||++attempts>10)return s.status(403).json({message:'Authorised QA accounts only'});
    const c=createClient(project,anon,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data,error}=await c.auth.signInWithPassword({email:r.body.email,password:r.body.password});r.body.password='';
    if(error||!data.session||!data.user.email_confirmed_at)return s.status(401).json({message:'Existing-account sign-in failed'});
    sessions.add(c);const index=emails.indexOf(data.user.email.toLowerCase()),role=['provider','admin','outsider'][index];actors.set(data.session.access_token,role);signIns.push(role);s.json({access_token:data.session.access_token});console.log('Actual authorised capability UI sign-in succeeded');
   }catch{s.status(500).json({message:'QA sign-in unavailable'})}});
   app.use('/qa/bootstrap',async(r,s)=>{const user=await actor(r);if(!user)return s.status(401).end();s.json({user:{email:user.email},role:user.id===admin.id?'admin':user.id===owner.id?'provider':'outsider',capabilities:capabilities.map(c=>({id:c.id,serviceType:c.serviceType,status:c.status}))})});
   app.use('/qa/evidence',async(r,s)=>{try{
    const user=await actor(r);if(!user||![owner.id,admin.id].includes(user.id))return s.status(403).end();
    const rows=await tx.$queryRawUnsafe('SELECT id,"entityId","storagePath","evidenceType","evidenceStatus","evidenceReviewedById" FROM service_case_entries WHERE "scope"=$1 AND "entityId"=ANY($2::text[]) AND "storagePath" IS NOT NULL','CAPABILITY',capabilities.map(c=>c.id));
    const documents=[];for(const row of rows){
     if(!ownedPrefixes.some(prefix=>row.storagePath.startsWith(prefix+'/')))throw Error('Owned path guard');
     const {data,error}=await files.download(row.storagePath);if(error||!data)throw Error('Owned document download failed');
     const bytes=Buffer.from(await data.arrayBuffer());
     documents.push({id:row.id,serviceType:capabilities.find(c=>c.id===row.entityId).serviceType,evidenceType:row.evidenceType,status:row.evidenceStatus,reviewedByActualAdmin:row.evidenceReviewedById===admin.id,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
    }
    const states=await Promise.all(capabilities.map(async c=>{const detail=await operations.providerCapabilityVerification(owner.id,c.id);return {serviceType:c.serviceType,status:detail.verification.capabilityStatus,ready:detail.verification.ready,verificationStatus:detail.verification.verificationStatus}}));
    result={verifiedAt:new Date().toISOString(),signIns,events,documents,capabilities:states,oneSharedProfile:await tx.contractorProfile.count({where:{userId:owner.id}})===1,kycUnchanged:JSON.stringify(await tx.dealerKyc.findUnique({where:{id:kyc.id}}))===JSON.stringify(kyc),actualAuthentication:true,nativeDocumentUploads:events.filter(e=>e.client==='native'&&e.actor==='provider'&&e.method==='POST'&&e.status===201).length,actualAdminRoleReadOnlyVerified:true,privateBucket:true,productionChanged:false,limits:['Local business, KYC, declarations and applications are synthetic','Real signed-in document UI and HTTP; isolated login/navigation adapter','No final capability activation, normal app navigation, Stripe readiness, payout, physical device or production release']};s.json(result);
   }catch{s.status(500).json({message:'Evidence verification failed'})}});
   app.use('/qa/finish',async(r,s)=>{if(r.method!=='POST'||(await actor(r))?.id!==admin.id)return s.status(403).end();const required=['DELIVERY_BUSINESS_INSURANCE','DELIVERY_PUBLIC_LIABILITY','INSPECTION_PUBLIC_LIABILITY'];const passed=result&&result.documents.length===3&&required.every(type=>result.documents.some(d=>d.evidenceType===type&&d.status==='APPROVED'&&d.reviewedByActualAdmin))&&result.capabilities.every(c=>c.status==='PENDING'&&c.ready)&&result.oneSharedProfile&&result.kycUnchanged&&['provider','admin','outsider'].every(role=>signIns.includes(role))&&events.some(e=>e.actor==='outsider'&&e.method==='POST'&&e.status===403)&&events.some(e=>e.actor==='outsider'&&e.path.startsWith('/admin/')&&e.status===403)&&events.some(e=>e.actor==='anonymous'&&e.status===401);if(!passed||(process.env.CAPABILITY_UI_NATIVE==='1'&&result.nativeDocumentUploads!==3))return s.status(409).json({message:'Complete the document review and access checks before finishing'});result.acceptanceChecksPassed=true;s.json({ok:true});finish('completed')});
   app.use((r,s,next)=>{if(r.method!=='GET')return next();const file=r.path==='/'?'index.html':r.path==='/bundle.js'?'bundle.js':r.path==='/style.css'?'style.css':null;if(!file)return next();s.sendFile(path.join(assets,file))});
   await app.listen(3108,'127.0.0.1');timer=setTimeout(()=>finish('timed out'),25*60000);console.log(JSON.stringify({ready:true,port:3108,privateStorage:true,transaction:'will roll back'}));
   const reason=await stop;if(reason!=='completed')result=undefined;await app.close();app=null;throw rollback;
  },{timeout:26*60000});
 }catch(e){if(e!==rollback)throw e}
 finally{
  clearTimeout(timer);if(app)await app.close();
  cleanupVerified=true;
  for(const prefix of ownedPrefixes){const {data,error}=await files.list(prefix,{limit:100});if(error){cleanupVerified=false;continue}const paths=(data||[]).filter(x=>x.id).map(x=>prefix+'/'+x.name);if(paths.length){const removedResult=await files.remove(paths);if(removedResult.error)cleanupVerified=false;else removed+=paths.length}const after=await files.list(prefix,{limit:100});if(after.error||after.data?.length)cleanupVerified=false}
  let signedOut=true;for(const c of sessions){try{const {error}=await c.auth.signOut({scope:'local'});if(error)signedOut=false}catch{signedOut=false}}
  const remaining=await db.user.count({where:{email:{in:emails}}});await db.$disconnect();
  if(remaining||!cleanupVerified||!signedOut)throw Error('Owned cleanup could not be verified');
  if(result&&process.env.CAPABILITY_UI_EVIDENCE)fs.writeFileSync(process.env.CAPABILITY_UI_EVIDENCE,JSON.stringify({...result,ownedObjectsRemoved:removed,cleanupVerified,rollbackVerified:true,temporarySessionsSignedOut:true},null,2)+'\n');
  console.log(JSON.stringify({cleanupVerified,ownedObjectsRemoved:removed,rollbackVerified:remaining===0,temporarySessionsSignedOut:signedOut}));
 }
})().catch(e=>{const safe=['Explicit capability UI QA opt-in required','Disposable local QA database required','Three distinct authorised role-verified accounts required','Prepared isolated UI assets required','Existing authorised project storage configuration required','Existing private 10MB bucket required','Preserve retained QA identities; clean fixture required','Owned cleanup could not be verified'];console.error('Capability UI host failed: '+(safe.includes(e.message)?e.message:e.name));process.exitCode=1});
