import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import React from 'react';
import {act,create} from 'react-test-renderer';
import ts from 'typescript';
import {createMutableStore} from './helpers/native-workspace-harness.mjs';
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const transpile=file=>ts.transpileModule(readFileSync(new URL('../src/'+file,import.meta.url),'utf8'),{compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
const filters={};runInNewContext(transpile('lib/outgoingOfferFilters.ts'),{exports:filters});
const workspaceModel={};runInNewContext(transpile('lib/nativeWorkspace.ts'),{exports:workspaceModel});
const auctionAccess={};runInNewContext(transpile('lib/workspaceAuctionAccess.ts'),{exports:auctionAccess});
async function mount(api,extra={},screen='BuyerOffersScreen'){const nav=[];
 const modules={react:React,'react-native':{...Object.fromEntries(['View','Text','TouchableOpacity','ScrollView','StatusBar','RefreshControl','TextInput','ActivityIndicator'].map(n=>[n,n])),Alert:{alert(){}},Dimensions:{get:()=>({width:600})},useWindowDimensions:()=>({width:600,fontScale:1}),StyleSheet:{create:x=>x},FlatList:({data,renderItem,ListHeaderComponent,ListEmptyComponent,ListFooterComponent})=>React.createElement('List',null,ListHeaderComponent,data.length?data.map(item=>React.createElement(React.Fragment,{key:item.id},renderItem({item}))):ListEmptyComponent,ListFooterComponent)},'@react-navigation/native':{useFocusEffect:cb=>React.useEffect(cb,[cb])},'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:0,bottom:0})},'expo-linear-gradient':{LinearGradient:'Gradient'},'expo-image':{Image:'Image'},'@/components/BrandIcon':{Ionicons:'Icon'},'../../lib/apiClient':{apiClient:api},'../../lib/listingsApi':{getListingById:async id=>({id,title:'Full vehicle'})},'../../lib/outgoingOfferFilters':filters,'../../lib/deliveryApi':{getMyDeliveryRequests:async()=>[]},'../../lib/haptics':{haptics:{success(){}}},'../../constants/colors':{Colors:{}},'../../constants/typography':{FontFamily:{},FontSize:{}},'../../constants/spacing':{Elevation:{},Radius:{}},...Object.fromEntries(['WebsiteTopBar','Button','IconButton','KeyboardStickyView','SaleCancellationSheet'].map(n=>['../../components/'+n,{[n]:n}])),'../../components/BottomSheet':{BottomSheet:({visible,children})=>visible?React.createElement('Sheet',null,children):null},'../../components/ui/ErrorBanner':{ErrorBanner:'ErrorBanner'},'../../components/ui/Skeleton':{Skeleton:'Skeleton'},'../../components/offers/CounterLedger':{CounterLedger:'Ledger'},'../../components/purchases/CompletePurchaseButton':{CompletePurchaseButton:'CompletePurchase'},'../../components/marketplace/AcceptedOfferTransport':{AcceptedOfferTransport:'AcceptedOfferTransport'}};
 Object.assign(modules,extra);const exports={};runInNewContext(transpile('screens/buyer/'+screen+'.tsx'),{exports,require:n=>{assert.ok(n in modules,n);return modules[n];}});let t;await act(async()=>{t=create(React.createElement(exports[screen],{navigation:{navigate:(...a)=>nav.push(a)}}));});return{t,nav};
}
const text=t=>t.root.findAllByType('Text').map(n=>n.children.join('')).join('|');
const click=(t,label)=>act(async()=>t.root.findAllByType('Button').find(n=>n.props.label===label).props.onPress());
const offers=[{id:'p',amount:'10000',status:'PENDING',listing:{id:'car',title:'Pending car',price:12000,images:['https://example.test/car.jpg']}},{id:'a',amount:'7500',status:'ACCEPTED',listing:{id:'sold',title:'Sold car',status:'SOLD'}},{id:'w',amount:100,status:'WITHDRAWN',listing:{title:'Withdrawn car'}},{id:'c',amount:100,status:'CANCELLED',listing:{title:'Cancelled car'}}];
test('current/history filters retain all offers, completed state, and native vehicle navigation',async()=>{const writes=[];const {t,nav}=await mount(async(p,o)=>{if(o)writes.push(p);return{success:true,data:offers};});assert.match(text(t),/Pending car/);assert.doesNotMatch(text(t),/Sold car/);assert.match(text(t),/£10,000.00/);await act(async()=>t.root.findByProps({accessibilityLabel:'View Pending car'}).props.onPress());assert.equal(nav[0][0],'VehicleDetail');assert.equal(nav[0][1].listing.id,'car');assert.equal(t.root.findAllByType('AcceptedOfferTransport').length,0);await click(t,'History 3');assert.match(text(t),/Purchase completed/);const transport=t.root.findByType('AcceptedOfferTransport');assert.equal(transport.props.offerId,'a');assert.equal(transport.props.listingId,'sold');assert.equal(transport.props.status,'ACCEPTED');assert.equal(transport.props.listingStatus,'SOLD');transport.props.navigation.navigate('Services');assert.equal(nav.at(-1)[0],'Services');assert.doesNotMatch(text(t),/Pending car/);await click(t,'Cancelled 2');assert.equal(t.root.findAllByType('AcceptedOfferTransport').length,0);assert.match(text(t),/This offer was cancelled/);assert.match(text(t),/You withdrew this offer/);assert.equal(writes.length,0);await act(async()=>t.unmount());});
test('amending a pending offer validates minimum, preserves message, submits only on save',async()=>{const writes=[];const {t}=await mount(async(p,o)=>{if(o){writes.push([p,JSON.parse(o.body)]);return{success:true};}return{success:true,data:offers};});await click(t,'Amend');assert.equal(writes.length,0);const amount=()=>t.root.findByProps({accessibilityLabel:'Amended offer amount'});await act(async()=>amount().props.onChangeText('8000'));await click(t,'Save amended offer');assert.equal(writes.length,0);assert.match(text(t),/at least £8,400.00/);await act(async()=>amount().props.onChangeText('8500.50'));await act(async()=>t.root.findByProps({accessibilityLabel:'Amended offer message'}).props.onChangeText('Synthetic test'));await click(t,'Save amended offer');assert.equal(writes[0][0],'/offers/p/amend');assert.equal(writes[0][1].amount,8500.5);assert.equal(writes[0][1].amountMin,8500.5);assert.equal(writes[0][1].message,'Synthetic test');await act(async()=>t.unmount());});
test('failed read is not presented as an empty current offers success',async()=>{const {t}=await mount(async()=>({success:false}));assert.equal(t.root.findAllByType('ErrorBanner').length,1);assert.doesNotMatch(text(t),/No current offers/);await act(async()=>t.unmount());});

test('Personal never borrows dealer bid permission; valid Work needs matching business permission',async()=>{
 const business={id:'fixture-business',isVerified:true};
 const owner={id:'owner',role:'DEALER',dealerProfile:business};
 const buyer={id:'buyer',role:'BUYER'};
 const employee={...buyer,dealerStaffMemberships:[{role:'SALES_AGENT',isActive:true,dealerProfile:business}]};
 for(const scenario of [
  {profile:owner,selected:'personal',canCancel:false},
  {profile:buyer,selected:'personal',canCancel:false},
  {profile:owner,selected:'dealer:fixture-business',canCancel:true},
  {profile:employee,selected:'dealer:fixture-business',canCancel:true},
  {profile:employee,selected:'dealer:fixture-business',access:{dealerProfileId:'other-business'},canCancel:false},
  {profile:owner,selected:'dealer:fixture-business',access:{permissions:[]},canCancel:false},
 ]){
  const workspace={};
  const modules={zustand:{create:createMutableStore},'../lib/nativeWorkspace':workspaceModel};
  runInNewContext(transpile('store/workspaceStore.ts'),{exports:workspace,require:n=>{assert.ok(n in modules,n);return modules[n];}});
  workspace.useWorkspaceStore.getState().reconcileProfile(scenario.profile);
  assert.equal(workspace.useWorkspaceStore.getState().selectWorkspace(scenario.selected),true);
  if(scenario.profile===buyer)assert.equal(workspace.useWorkspaceStore.getState().selectWorkspace('dealer:fixture-business'),false);
  let permissionReads=0;const writes=[];
  const {t}=await mount(async(path,options)=>{if(options)writes.push(path);return{success:true,data:[{id:'bid',listingId:'car',amount:'6500',isWinning:true,createdAt:new Date().toISOString(),listing:{id:'car',title:'Synthetic auction',images:[],auction:{id:'auction',status:'ACTIVE',winnerId:null,winningBidAmount:null}}}],pagination:{total:1701,totalPages:171}};},{
   '../../store/authStore':{useAuthStore:select=>select({role:'buyer',accountRole:scenario.profile.role.toLowerCase(),user:{id:scenario.profile.id}})},
   '../../store/workspaceStore':workspace,
   '../../lib/workspaceAuctionAccess':auctionAccess,
   '../../lib/dealerAccessApi':{getDealerAccess:async()=>{permissionReads++;return{ownerUserId:'owner',dealerProfileId:business.id,isVerified:true,permissions:['PLACE_BID'],...scenario.access};}},
   '../../lib/auctionApi':{},'@/components/BrandIcon':{Ionicons:'Icon',MaterialCommunityIcons:'Icon'},
  },'BuyerBidsScreen');
  assert.equal(permissionReads,scenario.selected==='personal'?0:1);
  assert.equal(text(t).includes('CANCEL BID'),scenario.canCancel);
  assert.match(text(t),/Page 1 of 171/);assert.match(text(t),/£6,500.00/);assert.equal(writes.length,0);
  await act(async()=>t.unmount());
 }
});
