import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {renderToStaticMarkup} from 'react-dom/server'
import React from 'react'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = path => readFileSync(new URL('../'+path,import.meta.url),'utf8')
const load = (path, mocks={}) => {
    const exports = {}
    const result = ts.transpileModule(source(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true,target:ts.ScriptTarget.ES2022},reportDiagnostics:true})
    assert.equal(result.diagnostics.length,0,path)
    new Function('exports','require','process',result.outputText)(exports,name=>Object.hasOwn(mocks,name)?mocks[name]:require(name),{env:{}})
    return exports
}
const trade = load('src/lib/tradeMarketplace.ts',{'./apiClient':{apiClient(){throw new Error('No API in visual tests')}}})
const profile = load('src/lib/profileImagePresentation.ts')
const Link = ({children,...props})=>React.createElement('a',props,children)
const save = load('src/components/tradexchange/marketplace/ProviderSaveButton.tsx',{'next/link':Link,'@/lib/tradeMarketplace':trade,'@/components/ui/Button':{Button:({variant,children,...props})=>React.createElement('button',props,children)}})
const {ProviderCard,priceLabel} = load('src/components/tradexchange/marketplace/ProviderCard.tsx',{'next/link':Link,'./ProviderSaveButton':save,'@/lib/tradeMarketplace':trade,'@/lib/profileImagePresentation':profile})
const fixed = pricePence => ({kind:'FIXED',pricePence})
const mileage = {kind:'MILEAGE',pencePerMile:125}
const provider = (extra={}) => ({id:'synthetic-offer',businessUserId:'synthetic-owner',businessId:'c2a601e1-5060-4c44-9e52-4003a023c36e',businessName:'Synthetic Motors',category:'delivery',logo:null,operatingArea:'B19',description:'Synthetic fixture only',collectionCoverage:{kind:'BASE_RADIUS',miles:25},destinationCoverage:{kind:'UK_NATIONWIDE'},pricing:{model:mileage,minimumPence:5000,basePence:1500,tax:{mode:'NONE'}},inspectionPackages:[],verified:true,rating:{average:4.8,count:3},completedJobs:12,coverageRequiresAddress:true,...extra})
const render=(extra={},props={})=>renderToStaticMarkup(React.createElement(ProviderCard,{provider:provider(extra),...props}))
const pkg = model=>({pricing:{model}})
test('provider card retains actual price, rating, location, coverage, settled count and verification',()=>{
    const html=render({}, {journey:'category=delivery&collectionPostcode=B19'})
    for(const label of ['Synthetic Motors','Operating postcode area: B19','Verified vehicle delivery provider','£1.25 per mile','Minimum £50.00','Base charge £15.00','No provider VAT','Within 25 miles of operating base','United Kingdom','Radius coverage is provisional','Overall account rating 4.8/5 (3 reviews)','12 completed paid service jobs','Excludes test, refunded and disputed jobs','Booking capacity is confirmed separately'])assert.ok(html.includes(label),label)
    assert.match(html,/href="\/profile\/synthetic-owner\?category=delivery&amp;collectionPostcode=B19#service-delivery"/)
    assert.match(html,/View Provider &amp; Get Quote/)
})
test('customer-charge preview hides potentially misleading partial service rates',()=>{
    const html=render({customerServiceChargePercent:3})
    assert.match(html,/Calculate total including the 3% customer service charge/)
    assert.doesNotMatch(html,/£1\.25|Minimum £50|Base charge £15/)
})
test('inspection has single service location and no destination or transport-only coverage',()=>{
    const html=render({category:'inspection',pricing:null,inspectionPackages:[pkg(fixed(10000))],destinationCoverage:null})
    assert.match(html,/Service coverage/);assert.doesNotMatch(html,/Destination coverage/);assert.match(html,/Packages from £100\.00/)
})
test('non-fixed and invalid package prices cannot render infinity or NaN',()=>{
    for(const model of [mileage,fixed(Infinity),fixed(NaN),fixed(-1)])assert.equal(priceLabel(provider({pricing:null,inspectionPackages:[pkg(model)]})),'Calculate your price')
    assert.equal(priceLabel(provider({pricing:null,inspectionPackages:[pkg(fixed(15000)),pkg(fixed(10000))]})),'Packages from £100.00')
    assert.equal(priceLabel(provider({pricing:null,inspectionPackages:[pkg(fixed(10000)),pkg(mileage)]})),'Fixed-price packages from £100.00')
})
test('missing statistics stay explicitly unknown; no verified claim or fake stars',()=>{
    const html=render({verified:false,rating:{count:0,average:null},completedJobs:null,operatingArea:null,coverageRequiresAddress:false})
    assert.match(html,/No account reviews yet/);assert.match(html,/Completed service count unavailable/);assert.match(html,/Not provided/)
    assert.doesNotMatch(html,/Verified vehicle delivery provider|Overall account rating|0 completed paid/)
})
test('saved provider remains a separate account-scoped control outside profile link',()=>{
    const saved={actorId:'synthetic-actor',authLoading:false,ready:true,loading:false,ids:new Set(),pending:new Set(),uncertain:new Set()}
    const html=render({}, {saved})
    assert.match(html,/<\/a><div[^>]+><div[^>]+><button[^>]+aria-pressed="false"/)
    assert.match(html,/Saved for your account\. This is not shared with your business\./)
    assert.match(html,/aria-label="Save Synthetic Motors for your account"/)
})
test('signed-out save uses original canonical profile return with journey and service anchor',()=>{
    const html=render({}, {journey:'collectionPostcode=B19',saved:{actorId:null,authLoading:false}})
    assert.match(html,/href="\/auth\/login\?redirect=%2Fprofile%2Fsynthetic-owner%3FcollectionPostcode%3DB19%23service-delivery"/)
})
test('all four categories use canonical service anchors and no legacy bidding',()=>{
    for(const category of ['delivery','collection','recovery','inspection']){
        const html=render({category})
        assert.ok(html.includes('#service-'+category))
        assert.doesNotMatch(html,/Make an Offer|Post a Job|Place Bid/)
    }
})
export {render,provider,React,ProviderCard}

test('web and native catalogue policy: malformed published transport rates never become a displayed price',()=>{
    for(const model of [{kind:'MILEAGE',pencePerMile:Infinity},{kind:'MILEAGE',pencePerMile:-1},{kind:'FIXED',pricePence:NaN},{kind:'FIXED',pricePence:2.5}]) {
        const p=provider({pricing:{...provider().pricing,model}})
        assert.equal(priceLabel(p),'Calculate your price')
        assert.doesNotMatch(render({pricing:p.pricing}),/Infinity|NaN/)
    }
})
test('web and native catalogue policy: malformed review counts, averages and verification are not trusted',()=>{
    for(const rating of [{average:Infinity,count:3},{average:4.7,count:-1},{average:6,count:3},{average:4.7,count:2.5}]) {
        const html=render({rating,verified:'true'})
        assert.match(html,/Account rating unavailable/)
        assert.doesNotMatch(html,/Overall account rating|Verified vehicle delivery provider|Infinity/)
    }
    assert.match(render({rating:{average:5,count:1}}),/Overall account rating 5.0\/5 \(1 review\)/)
})
test('guest save control preserves canonical return and readable theme-specific focus and label',()=>{
    for(const category of ['delivery','collection','recovery','inspection']){
        const html=render({category},{journey:'collectionPostcode=B19',saved:{actorId:null,authLoading:false}})
        const guest=html.match(/<a[^>]+href="\/auth\/login\?redirect=[^"]+"[^>]*>Sign in to save provider<\/a>/)?.[0]
        assert.ok(guest,category)
        for(const token of ['min-h-12','text-[#c91620]','dark:text-[#fecaca]','focus-visible:outline-2','dark:focus-visible:outline-[#fecaca]','%23service-'+category])assert.ok(guest.includes(token),token)
    }
})
