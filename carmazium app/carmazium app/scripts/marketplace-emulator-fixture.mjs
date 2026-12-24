// Actual native marketplace components with an isolated in-memory API.
// No credentials, external requests, production identity, storage or Stripe.
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,copyFileSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),theme=process.argv.includes('--dark')?'dark':'light';
const linkedVehicle=process.argv.includes('--linked-vehicle'),acceptedOffer=process.argv.includes('--accepted-offer');
const http=process.argv.includes('--http'),phone=process.argv.includes('--phone'),port=acceptedOffer?8094:http?8091:8090;
if(acceptedOffer&&http)throw Error('Accepted-offer fixture uses only the isolated in-memory API.');
const target=mkdtempSync(join(tmpdir(),'carmazium-marketplace-emulator-')),hashes={};
const files=['components/marketplace/AcceptedOfferTransport.tsx','components/marketplace/usePurchaseService.ts','components/marketplace/NativeMarketplace.tsx','components/marketplace/ProviderLocationFilters.tsx','context/LocationContext.tsx','components/marketplace/NativeQuotation.tsx','components/marketplace/NativeRoutingAttribution.tsx','components/marketplace/MarketplaceFields.tsx','components/Button.tsx','components/filters/ListPickerSheet.tsx','components/BrandIcon.tsx','components/ProfileImagePresentation.tsx','components/profile/ProfileReviewForm.tsx','components/SignInRequired.tsx','constants/colors.ts','constants/spacing.ts','constants/typography.ts','lib/profileImagePresentation.ts','lib/tradeMarketplace.ts'];
for(const name of files){const file='src/'+name;mkdirSync(dirname(join(target,file)),{recursive:true});copyFileSync(join(app,file),join(target,file));hashes[file]=createHash('sha256').update(readFileSync(join(app,file))).digest('hex');}
mkdirSync(join(target,'src/store'),{recursive:true});
writeFileSync(join(target,'src/store/authStore.ts'),"export const useAuthStore=(selector:any)=>selector({user:{id:'fixture-customer'},isAuthenticated:true});");
symlinkSync(join(app,'node_modules'),join(target,'node_modules'),process.platform==='win32'?'junction':'dir');
writeFileSync(join(target,'package.json'),JSON.stringify({name:'carmazium-marketplace-fixture',version:'1.0.0',private:true,main:'index.tsx',dependencies:JSON.parse(readFileSync(join(app,'package.json'))).dependencies}));
writeFileSync(join(target,'app.json'),JSON.stringify({expo:{name:'CarMazium marketplace fixture',slug:'carmazium-marketplace-fixture',version:'1.0.0',orientation:'portrait',newArchEnabled:true}}));
writeFileSync(join(target,'tsconfig.json'),JSON.stringify({extends:'expo/tsconfig.base',compilerOptions:{baseUrl:'.',paths:{'@/*':['src/*']}}}));
writeFileSync(join(target,'metro.config.js'),'const {getDefaultConfig}=require("expo/metro-config");const c=getDefaultConfig(__dirname);c.watchFolders=['+JSON.stringify(app)+'];c.resolver.nodeModulesPaths=['+JSON.stringify(join(app,'node_modules'))+'];module.exports=c;');
writeFileSync(join(target,'src/lib/apiClient.ts'),`
const categories=['delivery','collection','recovery','inspection'];
const rule={model:{kind:'MILEAGE',pencePerMile:125},minimumPence:5000,basePence:5000,tax:{mode:'NONE'}};
const provider=(category:string)=>({id:'revision-'+category,businessUserId:'fixture-business',businessId:'fixture-business-profile',businessName:'Synthetic QA Provider',logo:null,operatingArea:'B19',category,title:category,description:'Isolated native acceptance fixture',vehicleTypes:['CAR'],collectionCoverage:{kind:'UK_NATIONWIDE'},destinationCoverage:{kind:'UK_NATIONWIDE'},pricing:category==='inspection'?null:rule,inspectionPackages:category==='inspection'?[{id:'full',name:'Full inspection',description:'Mechanical checks',includedChecks:['Brakes','Engine'],durationMinutes:90,vehicleTypes:['CAR'],pricing:{...rule,model:{kind:'FIXED',pricePence:20000}}}]:[],rating:{average:4.7,count:3},completedJobs:0,verified:true});
const price=(category:string)=>{const gross=category==='inspection'?20000:6250;return {currency:'GBP',pricingVersion:'synthetic-v1',servicePence:category==='inspection'?20000:1250,basePence:category==='inspection'?0:5000,minimumAdjustmentPence:0,subtotalPence:gross,tax:{mode:'NONE'},taxPence:0,grossPence:gross,platformFeePence:Math.round(gross*.09),contractorPence:gross-Math.round(gross*.09)};};
export const fixture={category:'delivery',calls:[] as string[],booked:[] as string[]};
export async function apiClient<T>(path:string,options:any={}):Promise<T>{
 fixture.calls.push(path);const url=new URL(path,'http://fixture.invalid'),body=options.body?JSON.parse(options.body):{};
 const category=body.category||fixture.category;let data:any;
 if(url.pathname==='/services/marketplace/purchases/context'){if(url.searchParams.get('sourceOfferId')!=='33333333-3333-4333-8333-333333333333')throw Error('Missing accepted-offer source');data={listingId:'11111111-1111-4111-8111-111111111111',sourceOfferId:'33333333-3333-4333-8333-333333333333',vehicleRegistration:'AB12CDE',vehicleDetails:'Example selected car',existingJob:null};}\n else if(url.pathname==='/services/marketplace/providers'){const cat=url.searchParams.get('category');const items=cat?[provider(cat)]:categories.map(provider);data={items,total:items.length,page:1,pageSize:20};}
 else if(path==='/profiles/fixture-business')data={id:'fixture-business',displayName:'Synthetic QA Provider',accountLabel:'Partner Account',business:{id:'fixture-business-profile',companyName:'Synthetic QA Provider'},rating:{average:4.7,count:3},badges:[]};
 else if(path==='/services/marketplace/comparison'){fixture.category=category;const p=provider(category);data={items:[{provider:p,package:p.inspectionPackages[0]||null,price:price(category)}],details:body,total:1,page:1,pageSize:20,expiresAt:new Date(Date.now()+600000).toISOString(),routeMiles:category==='inspection'?null:10,message:'Synthetic route and price. No real service.',attribution:'Synthetic route'};}
 else if(path.endsWith('/quotations')){data={id:'quote-'+category,precision:body.collectionAddress?'ADDRESS_ESTIMATE':'POSTCODE_ESTIMATE',reservationAvailable:!!body.collectionAddress,expiresAt:new Date(Date.now()+600000).toISOString(),routeMiles:category==='inspection'?null:10,attribution:'Synthetic route',message:'Review the total before holding capacity.',price:price(category)};}
 else if(path.includes('/availability?'))data={date:url.searchParams.get('date'),timeZone:'Europe/London',windows:[{startMinute:540,endMinute:1020,remaining:1}]};
 else if(path.endsWith('/holds'))data={id:'hold-'+category,quotationId:'quote-'+category,...body,status:'HELD',bookingAvailable:true,expiresAt:new Date(Date.now()+300000).toISOString(),message:'Temporary synthetic hold. No payment.'};
 else if(path.endsWith('/booking')){if(true&&${acceptedOffer}&&(body.sourceOfferId!=='33333333-3333-4333-8333-333333333333'||body.listingId!=='11111111-1111-4111-8111-111111111111'))throw Error('Accepted purchase identity was lost');fixture.booked.push(category);data={jobId:'job-'+category,href:'/services/jobs/job-'+category,viewer:'customer',grossPence:price(category).grossPence};}
 else if(path.endsWith('/cancel'))data={id:'hold-'+category,status:'CANCELLED'};
 else throw Error('No external operation is available in this fixture.');
 return {data} as T;
}
`);
if(http){
 writeFileSync(join(target,'src/lib/apiClient.ts'),`
 export const fixture={category:'delivery',calls:[] as string[],booked:[] as string[],token:'',user:null as any};
 export async function login(email:string,password:string){const r=await fetch('http://127.0.0.1:3106/qa/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});const v=await r.json();if(!r.ok)throw Error(v.message||'Sign-in failed');fixture.token=v.access_token;fixture.user=v.user;}
 export async function logout(){const response=await fetch('http://127.0.0.1:3106/qa/logout',{method:'POST',headers:{Authorization:'Bearer '+fixture.token}});if(!response.ok)throw Error('Local sign-out could not be verified');fixture.token='';fixture.user=null;}
 export async function apiClient<T>(path:string,options:any={}):Promise<T>{
  if(!path.startsWith('/services/marketplace/')&&!path.startsWith('/profiles/'))throw Error('Unexpected isolated endpoint');
  fixture.calls.push(path);const r=await fetch('http://127.0.0.1:3106'+path,{...options,headers:{'Content-Type':'application/json',...(fixture.token?{Authorization:'Bearer '+fixture.token}:{})}});const data=await r.json();
  if(!r.ok)throw Error(Array.isArray(data.message)?data.message.join('. '):data.message||'Request failed');return data;
 }
 `);
 writeFileSync(join(target,'src/store/authStore.ts'),"import {fixture} from '../lib/apiClient';export const useAuthStore=(selector:any)=>selector({user:fixture.user,isAuthenticated:!!fixture.token});");
}
writeFileSync(join(target,'index.tsx'),`
import React,{useState} from 'react';
import {registerRootComponent} from 'expo';
import {Text,TextInput,View,StatusBar} from 'react-native';
import {SafeAreaProvider,SafeAreaView} from 'react-native-safe-area-context';
import {NavigationContainer} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {Colors,applyThemePalette} from './src/constants/colors';
applyThemePalette('%THEME%');
const {NativeMarketplace}=require('./src/components/marketplace/NativeMarketplace');
const {Button}=require('./src/components/Button');
const {AcceptedOfferTransport}=require('./src/components/marketplace/AcceptedOfferTransport');
import {fixture} from './src/lib/apiClient';
if(!%HTTP%)globalThis.fetch=async()=>{throw Error('Network disabled in native fixture');};
const Stack=createNativeStackNavigator();
function Screen(){const [purchase,setPurchase]=useState(null as any);const [category,setCategory]=useState('delivery'),[job,setJob]=useState(''),[signedIn,setSignedIn]=useState(!%HTTP%),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const field={color:Colors.textPrimary,backgroundColor:Colors.bgSurface,fontSize:18,minHeight:48,padding:12,borderWidth:1,borderColor:Colors.borderHi,borderRadius:8};
 if(!signedIn)return <SafeAreaView style={{flex:1,backgroundColor:Colors.bgPrimary,padding:24,gap:16}}><Text style={{color:Colors.textPrimary,fontSize:22}}>Existing authorised QA account</Text><Text style={{color:Colors.textPrimary,fontSize:16}}>Real Supabase sign-in. Separate local booking database. Synthetic routes; payments disabled.</Text><TextInput accessibilityLabel="QA email" value={email} onChangeText={setEmail} autoCapitalize="none" style={field}/><TextInput accessibilityLabel="QA password" value={password} onChangeText={setPassword} secureTextEntry style={field}/><Button label="Sign in to isolated QA" disabled={busy} onPress={async()=>{setBusy(true);try{await require('./src/lib/apiClient').login(email,password);setPassword('');setSignedIn(true);}catch(e:any){setError(e.message);}finally{setBusy(false);}}}/><Text style={{color:Colors.textPrimary,fontSize:16}}>{error}</Text></SafeAreaView>;

 return <SafeAreaView style={{flex:1,backgroundColor:Colors.bgPrimary,maxWidth:%WIDTH%,width:'100%',alignSelf:'center'}}>
 <StatusBar backgroundColor={Colors.bgPrimary} barStyle={'%THEME%'==='dark'?'light-content':'dark-content'}/>
 <Text style={{color:Colors.textPrimary,fontSize:16,padding:8}}>ISOLATED QA · %SCOPE%</Text>
 {%HTTP%&&<Button label="Sign out" onPress={async()=>{await require("./src/lib/apiClient").logout();setSignedIn(false);setJob("");}}/>}
 {job?<View style={{padding:16,gap:16}}><Text style={{color:Colors.textPrimary,fontSize:22}}>Native booking completed: {job}</Text><Text style={{color:Colors.textPrimary,fontSize:16}}>%BOOKING% Categories completed: {fixture.booked.join(', ')}</Text><Button label="Next category" onPress={()=>{const next=['delivery','collection','recovery','inspection'][(['delivery','collection','recovery','inspection'].indexOf(category)+1)%4];fixture.category=next;setCategory(next);setJob('');}}/></View>:
 %OFFER%&&!purchase?<View style={{padding:16,gap:16}}><Text style={{color:Colors.textPrimary,fontSize:20}}>Accepted offer: Example selected car</Text><Text style={{color:Colors.textPrimary,fontSize:16}}>Synthetic accepted offer, before a sale record exists.</Text><AcceptedOfferTransport offerId="33333333-3333-4333-8333-333333333333" listingId="11111111-1111-4111-8111-111111111111" status="ACCEPTED" listingStatus="OFFER_ACCEPTED" navigation={{navigate:(screen:string,params:any)=>{if(screen==='Services')setPurchase(params.marketplace);else setJob(params.jobId);}}}/></View>:
 <NativeMarketplace key={category} signedIn allowedCategories={["delivery","collection","recovery","inspection"]} initial={{...purchase,category,collectionPostcode:'B19 1ES',destinationPostcode:'B1 1AA',vehicleType:'CAR',vehicleCondition:'RUNNING',preferredDate:'2026-12-14',...%VEHICLE%}} onBooked={(id:string)=>{if(%HTTP%)fixture.booked.push(category);setJob(id);}} onSignIn={()=>{}} onClose={()=>{}}/>}
 </SafeAreaView>;
}
function App(){return <SafeAreaProvider><NavigationContainer><Stack.Navigator screenOptions={{headerShown:false}}><Stack.Screen name="Fixture" component={Screen}/></Stack.Navigator></NavigationContainer></SafeAreaProvider>;}
registerRootComponent(App);
`.replaceAll('%OFFER%',String(acceptedOffer)).replaceAll('%VEHICLE%',JSON.stringify(linkedVehicle?{listingId:'11111111-1111-4111-8111-111111111111',vehicleRegistration:'AB12CDE',vehicleDetails:'Example selected car'}:{})).replaceAll('%THEME%',theme).replaceAll('%WIDTH%',phone?'390':'900').replaceAll('%HTTP%',String(http)).replaceAll('%SCOPE%',http?'real sign-in, local DB, synthetic route':'synthetic account and route').replaceAll('%BOOKING%',http?'Saved in separate local QA database. Payments disabled.':'No real booking or payment.'));
writeFileSync(join(target,'fixture-manifest.json'),JSON.stringify({theme,phone,hashes,scope:http?'actual native components; real bearer HTTP to isolated local host; synthetic routes; no payments':'actual native components; synthetic in-memory API; network disabled'},null,2));
console.log(JSON.stringify({workspace:target,theme,phone,port,http,hashes}));
const child=spawn(process.execPath,[join(app,'node_modules/expo/bin/cli'),'start','--go','--localhost','--port',String(port)],{cwd:target,env:{...process.env,EXPO_PUBLIC_TRADEXCHANGE_MARKETPLACE_ENABLED:'true',EXPO_NO_DOTENV:'1',EXPO_OFFLINE:'1',CI:'1'},stdio:'inherit'});
child.on('exit',code=>process.exit(code??1));
