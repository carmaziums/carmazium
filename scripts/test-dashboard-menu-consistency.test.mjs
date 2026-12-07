import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
const read = file => fs.readFileSync(new URL('../'+file,import.meta.url),'utf8')
function load(file) {
 const exports={}
 const compiled=ts.transpileModule(read(file),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 vm.runInNewContext(compiled,{exports,URL,URLSearchParams,require:name=>{if(name==='lucide-react')return new Proxy({},{get:(_,key)=>key});throw Error(name)}})
 return exports
}
const {groupDashboardMenu,activeDashboardMenuHref}=load('src/lib/dashboardMenu.ts')
const {DEALER_ROUTE_CONFIG}=load('src/config/dealerRouteConfig.ts')
const canonical=DEALER_ROUTE_CONFIG.filter(item=>!item.menuParent)
test('interleaved Personal menu entries form one stable section each',()=>{
 const input=[{href:'/home',section:'Dashboard'},{href:'/cars',section:'Selling'},{href:'/saved',section:'Buying'},{href:'/settings',section:'Account'},{href:'/enquiries',section:'Selling'},{href:'/messages',section:'Account'}]
 const grouped=groupDashboardMenu(input)
 assert.deepEqual(Array.from(grouped,item=>item.href),['/home','/cars','/enquiries','/saved','/settings','/messages'])
 assert.equal(input[4].href,'/enquiries')
})
test('Personal Home is active with or without its default query',()=>{
 const links=[{href:'/dashboard/user?tab=overview'},{href:'/dashboard/user?tab=cars'},{href:'/dashboard/user?tab=bids'}]
 assert.equal(activeDashboardMenuHref(links,'/dashboard/user',''),links[0].href)
 assert.equal(activeDashboardMenuHref(links,'/dashboard/user','tab=cars'),links[1].href)
 assert.equal(activeDashboardMenuHref(links,'/dashboard/user','tab=bids'),links[2].href)
})
test('exact offers destination wins over overlapping customer prefix',()=>{
 assert.equal(activeDashboardMenuHref(canonical,'/dashboard/dealer/offers',''),'/dashboard/dealer/offers')
 assert.equal(activeDashboardMenuHref(canonical,'/dashboard/dealer/crm',''),'/dashboard/dealer/crm')
})
test('purchase filters have one menu entry and old pages remain mapped',()=>{
 for(const alias of ['/dashboard/dealer/purchases/retail','/dashboard/dealer/purchases/history','/dashboard/dealer/auctions/won']){
  assert.equal(DEALER_ROUTE_CONFIG.find(item=>item.href===alias).menuParent,'/dashboard/dealer/purchases')
  assert.ok(!canonical.some(item=>item.href===alias))
  assert.equal(activeDashboardMenuHref(canonical,alias,''),'/dashboard/dealer/purchases')
 }
 for(const query of ['tab=completed&channel=all','tab=progress&channel=retail','tab=cancelled','detail=wins'])assert.equal(activeDashboardMenuHref(canonical,'/dashboard/dealer/purchases',query),'/dashboard/dealer/purchases')
})
test('actionable cancellation requests remain distinct from purchase history',()=>{
 const route=canonical.find(item=>item.href==='/dashboard/cancellations')
 assert.equal(route.label,'Cancellation requests')
 assert.equal(activeDashboardMenuHref(canonical,route.href,''),route.href)
})
test('finance display preferences have one settings entry, with legacy route retained',()=>{
 assert.equal(DEALER_ROUTE_CONFIG.find(item=>item.href==='/dashboard/dealer/finance').menuParent,'/profile?section=business')
 assert.match(read('src/app/profile/page.tsx'),/<FinancePreference\s*\/>/)
 assert.ok(!canonical.some(item=>item.label==='Finance Calculator'))
})
test('personal catalogue removes duplicate entry points while legacy actions stay reachable',()=>{
 const cards=JSON.parse(read('src/data/dashboardCards.json'))
 assert.ok(!cards.personal.some(item=>['user-auction-bids','user-deliveries'].includes(item.id)))
 assert.match(read('src/app/dashboard/user/page.tsx'),/Ask a seller to arrange delivery/)
 assert.match(read('src/app/dashboard/user/page.tsx'),/View auction bids and cancellation options/)
 assert.match(read('carmazium app/carmazium app/src/screens/buyer/BuyerOffersScreen.tsx'),/navigate\('BuyerDeliveryRequests'\)/)
 assert.match(read('carmazium app/carmazium app/src/screens/buyer/BuyerOffersScreen.tsx'),/navigate\('BuyerBids'\)/)
 for(const [mode,items]of Object.entries(cards).filter(([mode])=>mode!=='business')){
  assert.equal(new Set(items.map(item=>item.href)).size,items.length,mode)
 }
 assert.ok(canonical.some(item=>item.href==='/dashboard/warranties'))
})
test('service work tabs retain their distinct current destination',()=>{
 const links=[{href:'/dashboard/service/jobs'},{href:'/dashboard/service/jobs?tab=mine'}]
 assert.equal(activeDashboardMenuHref(links,'/dashboard/service/jobs',''),links[0].href)
 assert.equal(activeDashboardMenuHref(links,'/dashboard/service/jobs','tab=mine'),links[1].href)
})

test('specific admin service query wins over the unfiltered page',()=>{
 const links=[{href:'/dashboard/admin/services'},{href:'/dashboard/admin/services?serviceType=WARRANTY'}]
 assert.equal(activeDashboardMenuHref(links,'/dashboard/admin/services','serviceType=WARRANTY'),links[1].href)
 assert.equal(activeDashboardMenuHref(links,'/dashboard/admin/services',''),links[0].href)
})

test('Personal menu identity uses the person rather than a passed business name',()=>{
 const sidebar=read('src/components/dashboard/DashboardSidebar.tsx')
 assert.match(sidebar,/userType: 'Personal Account', userName: \[profile.firstName, profile.lastName\]/)
})
