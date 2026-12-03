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
