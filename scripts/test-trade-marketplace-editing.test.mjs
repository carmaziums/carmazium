import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const exports = {}
const source = readFileSync(new URL('../src/lib/tradeMarketplaceEditing.ts', import.meta.url), 'utf8')
new Function('exports', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exports)
const { copyTransportSettings, applyWorkingHours, previewSimplePrice } = exports
const rule = () => ({ version: 'published-v1', model: { kind: 'MILEAGE', pencePerMile: 125 }, billableLegs: ['COLLECTION_TO_DESTINATION'], minimumPence: 5000, basePence: 0, charges: [], discounts: [], discountTiming: 'BEFORE_MINIMUM', tax: { mode: 'NONE' } })
test('copied transport settings are independent and do not copy a pricing version', () => {
    const source = { capabilityId: 'must-not-copy', verificationStatus: 'VERIFIED', published: true, schemaVersion: 1, title: 'Delivery', description: 'My service', vehicleTypes: ['CAR'], collectionCoverage: { kind: 'POSTCODE_AREAS', areas: ['B'] }, destinationCoverage: { kind: 'UK_NATIONWIDE' }, pricing: rule(), inspectionPackages: [], availability: { weekly: [{ day: 1, startMinute: 540, endMinute: 1020, capacity: 2 }], unavailableDates: ['2027-01-01'], timeZone: 'Europe/London', bookingMode: 'PROVIDER_CONFIRMED' } }
    const copy = copyTransportSettings(source, 'collection', 'Collection')
    copy.pricing.minimumPence = 7500; copy.collectionCoverage.areas.push('CV'); copy.availability.weekly[0].capacity = 3
    assert.equal(source.pricing.minimumPence, 5000); assert.deepEqual(source.collectionCoverage.areas, ['B']); assert.equal(source.availability.weekly[0].capacity, 2)
    assert.equal('verificationStatus' in copy, false); assert.equal('capabilityId' in copy, false); assert.equal('published' in copy, false)
    assert.equal(copy.title, 'Collection'); assert.equal(copy.pricing.version, 'draft'); assert.equal(source.pricing.version, 'published-v1')
    assert.throws(() => copyTransportSettings(source, 'inspection', 'Inspection'))
})
test('applying copied hours replaces selected days without doubling capacity and preserves other days', () => {
    const weekly = [{ day: 1, startMinute: 540, endMinute: 600, capacity: 1 }, { day: 1, startMinute: 660, endMinute: 900, capacity: 1 }, { day: 6, startMinute: 600, endMinute: 900, capacity: 1 }]
    assert.deepEqual(applyWorkingHours(weekly, [1, 2, 2], 540, 1020, 2), [{ day: 1, startMinute: 540, endMinute: 1020, capacity: 2 }, { day: 2, startMinute: 540, endMinute: 1020, capacity: 2 }, weekly[2]])
    assert.equal(applyWorkingHours(weekly, [1], 540, 1440, 1)[0].endMinute,1440)
    for (const args of [[[],540,1020,1],[[1],1020,540,1],[[1],540,1020,0],[[7],540,1020,1]]) assert.throws(() => applyWorkingHours(weekly,...args))
})
test('preview matches minimum, base and 9% half-up rounding with no lost pennies', () => {
    for (const [miles, price] of [[0,5000],[2,5000],[40,5000],[10,5000],[25,5000],[50,6250],[100,12500],[200,25000]]) {
        const p = previewSimplePrice(rule(),miles); assert.equal(p.grossPence,price); assert.equal(p.platformFeePence+p.contractorPence,price)
    }
    assert.deepEqual(previewSimplePrice(rule(),50), { grossPence:6250,platformFeePence:563,contractorPence:5687 })
    assert.equal(previewSimplePrice({...rule(),basePence:2000},50).grossPence,8250)
    assert.deepEqual(previewSimplePrice({...rule(),model:{kind:'FIXED',pricePence:20000},billableLegs:[]},0), {grossPence:20000,platformFeePence:1800,contractorPence:18200})
})
test('preview respects VAT and refuses unsupported rules or invalid distances', () => {
    assert.equal(previewSimplePrice({...rule(),tax:{mode:'EXCLUSIVE',basisPoints:2000}},100).grossPence,15000)
    assert.equal(previewSimplePrice({...rule(),tax:{mode:'INCLUSIVE',basisPoints:2000}},100).grossPence,12500)
    assert.equal(previewSimplePrice({...rule(),charges:[{id:'extra',amountPence:100}]},100),null)
    for(const distance of [-1,NaN,0.5,10001]) assert.equal(previewSimplePrice(rule(),distance),null)
})

test('two miles respects the floor and an additional call-out without adding the minimum twice', () => {
    assert.deepEqual(previewSimplePrice(rule(),2),{grossPence:5000,platformFeePence:450,contractorPence:4550})
    assert.equal(previewSimplePrice({...rule(),basePence:5000},2).grossPence,5250)
})
test('legacy configuration adoption preserves service overrides and saved shared settings', () => {
    const base = {schemaVersion:1,title:'Delivery',description:'Transport',vehicleTypes:['CAR'],collectionCoverage:null,destinationCoverage:null,pricing:rule(),inspectionPackages:[],availability:null}
    const recovery = {...structuredClone(base),pricing:{...rule(),version:'recovery-v1',model:{kind:'MILEAGE',pencePerMile:175}}}
    const settings = exports.transportSettingsFromRows([{category:'delivery',configuration:base},{category:'collection',configuration:{...base,pricing:{...rule(),version:'collection-v1'}}},{category:'recovery',configuration:recovery}],base)
    assert.equal(settings.overrides.collection,undefined)
    assert.equal(settings.overrides.recovery.pricing.model.pencePerMile,175)
    settings.defaults.pricing.minimumPence=6000
    assert.equal(base.pricing.minimumPence,5000)
    const saved=exports.transportSettingsFromRows([{category:'delivery',configuration:{...base,transportSettings:settings}}],base)
    assert.deepEqual(saved,settings); assert.notEqual(saved,settings)
})

const marketplace = {}
new Function('exports', 'require', 'process', ts.transpileModule(readFileSync(new URL('../src/lib/tradeMarketplace.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText)(marketplace, () => ({ apiClient: () => { throw new Error('No network calls in helper tests') } }), { env: {} })
test('address confirmation reuses the postcode and leaves mismatched pasted postcodes for server rejection', () => {
    assert.equal(marketplace.addressWithPostcode('10 Example Road, Birmingham', 'B19 1ES'), '10 Example Road, Birmingham, B19 1ES')
    assert.equal(marketplace.addressWithPostcode('10 Example Road B19 1ES', 'B19 1ES'), '10 Example Road B19 1ES')
    assert.equal(marketplace.addressWithPostcode('10 Example Road B18 1AA', 'B19 1ES'), '10 Example Road B18 1AA')
})
test('quotation throttling is explained without changing or hiding a routing failure', () => {
    assert.match(marketplace.quotationErrorMessage(new Error('ThrottlerException: Too Many Requests')), /wait a minute/)
    assert.equal(marketplace.quotationErrorMessage(new Error('The road route could not be verified.')), 'The road route could not be verified.')
})

test('comparison handoff carries inputs and chosen inspection package but never trusts a price', () => {
    const result = { details: { category:'inspection', collectionPostcode:'B19 1ES', destinationPostcode:null, vehicleType:'CAR', vehicleCondition:null, preferredDate:'2099-01-05', grossPence:1 }, price:{grossPence:1} };
    const params = new URLSearchParams(marketplace.comparisonJourney(result,{package:{id:'full & detailed'},price:{grossPence:1}}));
    assert.deepEqual([...params.keys()],['collectionPostcode','vehicleType','preferredDate','packageId']);
    assert.equal(params.get('packageId'),'full & detailed');
    assert.equal(params.get('collectionPostcode'),'B19 1ES');
});
test('transport comparison handoff preserves condition and both route endpoints', () => {
    const result={details:{collectionPostcode:'B19 1ES',destinationPostcode:'SW1A 1AA',vehicleType:'CAR',vehicleCondition:'RUNNING',preferredDate:null}};
    const params=new URLSearchParams(marketplace.comparisonJourney(result,{package:null}));
    assert.equal(params.get('destinationPostcode'),'SW1A 1AA'); assert.equal(params.get('vehicleCondition'),'RUNNING');
    assert.equal(params.has('packageId'),false);
});

test('future customer pricing separates commission, refundable charge and supplier share', () => {
    const preview = exports.previewCustomerPricing
    assert.deepEqual(preview(rule(),2), {grossPence:5000,platformFeePence:450,contractorPence:4550,customerServiceChargePence:150,customerTotalPence:5150})
    assert.equal(preview(rule(),50).customerTotalPence,6438)
    assert.equal(preview({...rule(),tax:{mode:'EXCLUSIVE',basisPoints:2000}},100).customerTotalPence,15450)
    assert.equal(preview({...rule(),minimumPence:1},0).customerServiceChargePence,0)
    assert.equal(preview({...rule(),minimumPence:2147483647},0),null)
    assert.equal(preview({...rule(),discounts:[{}]},2),null)
})

test('the rendered earnings preview shows the customer total separately from the supplier share', async () => {
    const { createRequire } = await import('node:module')
    const require = createRequire(import.meta.url)
    const React = require('react')
    const { renderToStaticMarkup } = require('react-dom/server')
    function load(path, resolve) {
        const source = readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')
        const compiled = ts.transpileModule(source, {fileName:path, compilerOptions:{
            module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX
        }})
        const result = {}
        new Function('exports','require',compiled.outputText)(result,resolve)
        return result
    }
    const marketplace = load('lib/tradeMarketplace.ts', name => name === './apiClient' ? {} : require(name))
    const { ServiceEarningsPreview } = load('components/tradexchange/marketplace/ServiceEarningsPreview.tsx', name =>
        name === '@/lib/tradeMarketplaceEditing' ? exports : name === '@/lib/tradeMarketplace' ? marketplace : require(name))
    const html = renderToStaticMarkup(React.createElement(ServiceEarningsPreview,{rule:rule()}))
    for (const text of ['Customer service charge (3%)','£1.50','Customer pays','£51.50','£4.50','Your share','£45.50'])
        assert.ok(html.includes(text),text)
    assert.ok(!html.includes('provider pays payment processing fees'))
})

test('a provisional window suggests the UK date without carrying a reservation or price', () => {
    const result = { details: { collectionPostcode: 'B19 1ES', vehicleType: 'CAR', preferredDate: null } }
    const item = { window: { date: '2099-07-02', startsAt: '2099-07-01T23:30:00Z' }, price: { grossPence: 5000 } }
    const params = new URLSearchParams(marketplace.comparisonJourney(result, item))
    assert.deepEqual(Object.fromEntries(params), { collectionPostcode: 'B19 1ES', vehicleType: 'CAR', preferredDate: '2099-07-02' })
})

test('admin planning estimates reconcile with booking and cumulative refund arithmetic', async () => {
    const { createRequire } = await import('node:module')
    const require = createRequire(import.meta.url)
    function load(path, dependencies={}) {
        const out={}
        const code=ts.transpileModule(readFileSync(new URL('../'+path,import.meta.url),'utf8'),{
            fileName:path,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}
        }).outputText
        new Function('exports','require',code)(out,name=>dependencies[name] ?? require(name))
        return out
    }
    const planner=load('src/lib/tradeContribution.ts')
    const money=load('backend/src/services/marketplace-money.ts')
    const actual=load('backend/src/services/marketplace-customer-charge.ts',{'./marketplace-money':money})
    const plan=changes=>planner.planContribution({...planner.initialPlan,...changes})
    assert.equal(plan({}).contribution,792)
    assert.equal(plan({}).chargeBalance,-108)
    assert.equal(plan({price:'50'}).contribution,282)
    assert.equal(plan({price:'200'}).contribution,1815)
    assert.equal(plan({bookings:'10'}).average,972)
    assert.equal(plan({bookings:'10',batch:'4'}).payouts,3)
    assert.equal(plan({bookings:'10',batch:'4'}).payoutFees,258)
    const partial=plan({refund:'40',cardRate:'0',cardFixed:'2.50',credit:'0.50'})
    assert.equal(partial.returned,4120)
    assert.equal(partial.recovered,200)
    assert.equal(partial.supplier,5260)
    const paid=plan({alreadyPaid:true,refund:'40'})
    assert.equal(paid.supplier,9100)
    assert.equal(paid.withheld,0)
    assert.equal(paid.outstanding,3815)
    assert.equal(paid.payoutFees,33)
    assert.equal(paid.contribution,-3328)
    const cleared=plan({alreadyPaid:true,refund:'40',received:'38.15'})
    assert.equal(cleared.outstanding,0)
    assert.equal(cleared.contribution,487)
    assert.ok(plan({alreadyPaid:true,refund:'40',received:'38.16'}).error)
    assert.equal(plan({refund:'100',received:'1.75'}).contribution,0)
    const full=plan({refund:'100'})
    assert.equal(full.outstanding,175)
    assert.equal(full.contribution,-175)
    assert.equal(full.activeFee,0)
    assert.equal(full.payouts,0)
    for (const invalid of [{price:'1e2'},{refund:'100.01'},{credit:'1'},{cardRate:'100.01'},{batch:'0'},{price:'0.001'}])
        assert.ok(plan(invalid).error)
    for (const price of [30,51,101,999,10001,99887]) {
        const split={...actual.customerChargeSplit(price),currency:'GBP'}
        for (const refund of [1,Math.floor(price/2),price-1,price]) {
            const r=plan({price:(price/100).toFixed(2),refund:(refund/100).toFixed(2),bookings:'7',batch:'3'})
            const adjustment=actual.customerChargeRefund(split,0,refund)
            assert.equal(r.paid,split.grossPence)
            assert.equal(r.returned,adjustment.customerRefundPence)
            assert.equal(r.commission,split.platformFeePence-adjustment.commissionCreditPence)
            assert.equal(r.contribution,(r.paid-r.returned-r.supplier)*7-r.costs)
        }
    }
    const {ContributionPlanner}=load('src/app/dashboard/admin/services/ContributionPlanner.tsx',{'@/lib/tradeContribution':planner})
    const html=require('react-dom/server').renderToStaticMarkup(require('react').createElement(ContributionPlanner))
    for(const label of ['7.92','1.08','Reset estimates','Supplier receives','Actual fees may differ']) assert.ok(html.includes(label),label)
})
