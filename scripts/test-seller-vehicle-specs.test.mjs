import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import ts from "typescript"

// Transpile the actual helper used by the Next.js seller wizard without
// introducing a separate browser test runner or changing the release build.
const source = readFileSync(new URL("../src/lib/sellerVehicleSpecs.ts", import.meta.url), "utf8")
const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
})
assert.equal(compiled.diagnostics?.filter((d) => d.category === ts.DiagnosticCategory.Error).length, 0)
const exports = {}
runInNewContext(compiled.outputText, { exports }, { filename: "sellerVehicleSpecs.js" })
const {
    normalizeSellerTransmission,
    normalizeSellerBodyType,
    normalizeVehicleRegistration,
    resolveSellerVehicleSpecs,
} = exports

const carBodies = ["SEDAN", "HATCHBACK", "SUV", "ESTATE", "PICKUP_TRUCK"]
const hgvBodies = ["HGV_BOX", "HGV_FLATBED"]

test("common user and lookup transmission spellings resolve to backend enum values", () => {
    for (const value of ["manual", " MANUAL ", "Manual"]) assert.equal(normalizeSellerTransmission(value), "MANUAL")
    for (const value of ["Automatic", "auto", "AUTOMATIC"]) assert.equal(normalizeSellerTransmission(value), "AUTOMATIC")
    for (const value of ["semi-automatic", "Semi Automatic", "SEMI_AUTOMATIC"]) {
        assert.equal(normalizeSellerTransmission(value), "SEMI_AUTOMATIC")
    }
    assert.equal(normalizeSellerTransmission("continuously variable"), "CVT")
    assert.equal(normalizeSellerTransmission("UNKNOWN"), "")
})

test("body types accept simple spelling aliases but cannot cross vehicle categories", () => {
    assert.equal(normalizeSellerBodyType("Saloon", carBodies), "SEDAN")
    assert.equal(normalizeSellerBodyType("hatch back", carBodies), "HATCHBACK")
    assert.equal(normalizeSellerBodyType("pickup", carBodies), "PICKUP_TRUCK")
    assert.equal(normalizeSellerBodyType("HGV box", hgvBodies), "HGV_BOX")
    assert.equal(normalizeSellerBodyType("HGV_BOX", carBodies), "")
    assert.equal(normalizeSellerBodyType("SUV", hgvBodies), "")
})

test("manual seller choices survive a delayed conflicting lookup for the same registration", () => {
    const specs = resolveSellerVehicleSpecs(
        { vrm: "AB12 CDE", transmission: "MANUAL", bodyType: "HATCHBACK" },
        { vrm: "ab12cde", transmission: "AUTOMATIC", bodyType: "SEDAN" },
        carBodies,
    )
    assert.equal(specs.transmission, "MANUAL")
    assert.equal(specs.bodyType, "HATCHBACK")
})

test("new lookup fills both empty fields without requiring repeat entry", () => {
    const specs = resolveSellerVehicleSpecs(
        { vrm: "AB12CDE", transmission: "", bodyType: "" },
        { vrm: "AB12 CDE", transmission: "manual", bodyType: "Saloon" },
        carBodies,
    )
    assert.equal(specs.transmission, "MANUAL")
    assert.equal(specs.bodyType, "SEDAN")
})

test("lookup can fill body type without changing a manually selected gearbox", () => {
    const specs = resolveSellerVehicleSpecs(
        { vrm: "AB12 CDE", transmission: "MANUAL", bodyType: "" },
        { vrm: "AB12CDE", transmission: "auto", bodyType: "SUV" },
        carBodies,
    )
    assert.equal(specs.transmission, "MANUAL")
    assert.equal(specs.bodyType, "SUV")
})

test("a different registration does not inherit the old vehicle's specifications", () => {
    const specs = resolveSellerVehicleSpecs(
        { vrm: "AB12 CDE", transmission: "MANUAL", bodyType: "SUV" },
        { vrm: "CD34EFG", transmission: "AUTOMATIC", bodyType: "SEDAN" },
        carBodies,
    )
    assert.equal(specs.transmission, "AUTOMATIC")
    assert.equal(specs.bodyType, "SEDAN")
    assert.equal(normalizeVehicleRegistration("cd34 efg"), "CD34EFG")
})

test("bad external body type never prevents a valid seller choice being retained", () => {
    const specs = resolveSellerVehicleSpecs(
        { vrm: "AB12CDE", transmission: "manual", bodyType: "SUV" },
        { vrm: "AB12CDE", transmission: "BAD_TYPE", bodyType: "HGV_BOX" },
        carBodies,
    )
    assert.equal(specs.transmission, "MANUAL")
    assert.equal(specs.bodyType, "SUV")
})

test("missing motorcycle body type remains empty and cannot become a hidden blocker", () => {
    const specs = resolveSellerVehicleSpecs(
        { vrm: "AB12CDE", transmission: "", bodyType: "" },
        { vrm: "AB12CDE", transmission: "manual", bodyType: "SUV" },
        [],
    )
    assert.equal(specs.transmission, "MANUAL")
    assert.equal(specs.bodyType, "")
})

test("seller wizard uses the policy at validation, lookup, landing merge and submit boundaries", () => {
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    assert.match(wizard, /if \(!isCaravan && !normalizeSellerTransmission\(formData\.transmission\)\) missing\.push\('transmission'\)/)
    assert.match(wizard, /if \(isCaravan\) \{[\s\S]*?const missing: string\[\] = \[\]/)
    assert.match(wizard, /if \(formData\.vehicleType !== 'MOTORCYCLE' && !normalizeSellerBodyType\(formData\.bodyType, bodyTypeKeys\)\)/)
    assert.match(wizard, /if \(lookupId !== lookupRequestRef\.current\) return/)
    assert.match(wizard, /if \(normalizeVehicleRegistration\(prev\.vrm\) !== requestedVrm\) return prev/)
    assert.ok(wizard.match(/resolveSellerVehicleSpecs\(/g)?.length >= 2)
    assert.match(wizard, /transmission: normalizeSellerTransmission\(formData\.transmission\) \|\| undefined/)
    assert.match(wizard, /bodyType: normalizeSellerBodyType\(formData\.bodyType, bodyTypeKeys\) \|\| undefined/)
})


const pendingSource = readFileSync(new URL("../src/lib/pendingSellerHandoff.ts", import.meta.url), "utf8")
const pendingOutput = ts.transpileModule(pendingSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
})
assert.equal(pendingOutput.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
const handoff = {}
runInNewContext(pendingOutput.outputText, {
    exports: handoff,
    require: id => {
        assert.equal(id, "./sellerVehicleSpecs")
        return exports
    },
}, { filename: "pendingSellerHandoff.js" })
const { createSellerHandoff, parseSellerHandoff, saveSellerHandoff, readSellerHandoff, clearSellerHandoff, SELLER_HANDOFF_KEY } = handoff

test("guest FREE Auction and £1 Retail handoffs retain selected vehicle, normalized VRM and journey only", () => {
    for (const listingType of ["AUCTION", "CLASSIFIED"]) {
        const saved = createSellerHandoff(listingType, {
            vrm: "AB12 CDE", make: "Ford", model: "Focus", year: "2019", mileage: "45000",
            transmission: "MANUAL", bodyType: "HATCHBACK", fuelType: "PETROL",
            email: "private@example.test", priceAsking: "19999", images: ["private-photo"],
        }, "550e8400-e29b-41d4-a716-446655440000", true, 100)
        assert.equal(saved.listingType, listingType)
        assert.equal(saved.vehicle.vrm, "AB12CDE")
        assert.equal(saved.vehicle.transmission, "MANUAL")
        assert.equal(saved.vehicle.bodyType, "HATCHBACK")
        assert.equal(saved.vehicle.email, undefined)
        assert.equal(saved.vehicle.priceAsking, undefined)
        assert.equal(saved.vehicle.images, undefined)
        assert.equal(parseSellerHandoff(JSON.stringify(saved), 101)?.valuationId, "550e8400-e29b-41d4-a716-446655440000")
    }
})

test("DVSA-backed auction selection keeps known vehicle specs, MOT facts and nothing confidential", () => {
    const vehicle = {
        vrm: "AB18 XYZ", make: "HONDA", model: "JAZZ", variant: "EX",
        year: "2018", mileage: "45000", vehicleType: "CAR",
        fuelType: "PETROL", transmission: "CVT", bodyType: "HATCHBACK",
        color: "BLUE", primaryColour: "BLUE", engineSize: "1318",
        bhp: "101", doors: "5", seats: "5",
        euroStandard: "EURO_6", co2Emissions: "106",
        motStatus: "Valid", taxStatus: "Taxed", motExpiryDate: "2027-01-15",
        dateOfLastV5CIssued: "2022-02-10", firstUsedDate: "2018-01-22",
        motHistory: [{
            completedDate: "2026-01-10 11:00:00",
            testResult: "PASSED",
            odometerValue: "38000",
            odometerUnit: "MI",
            motTestNumber: "12345678901",
            defects: [{ type: "ADVISORY", text: "Tyre approaching legal limit", dangerous: false }],
        }],
        vin: "must-not-be-saved", secretKey: "must-not-be-saved", images: ["must-not-be-saved"],
    }
    const now = Date.now()
    const saved = createSellerHandoff("AUCTION", vehicle, "journey-123", true, now)
    const restored = parseSellerHandoff(JSON.stringify(saved), now + 20)
    assert.equal(restored.listingType, "AUCTION")
    for (const field of ["make", "model", "variant", "year", "mileage", "fuelType", "transmission", "bodyType", "engineSize", "co2Emissions", "motStatus", "motExpiryDate", "firstUsedDate"]) {
        assert.equal(restored.vehicle[field], vehicle[field], field)
    }
    assert.equal(restored.vehicle.vrm, "AB18XYZ")
    assert.equal(restored.vehicle.motHistory[0].odometerValue, "38000")
    assert.equal(restored.vehicle.motHistory[0].defects[0].type, "ADVISORY")
    assert.equal(restored.vehicle.vin, undefined)
    assert.equal(restored.vehicle.secretKey, undefined)
    assert.equal(restored.vehicle.images, undefined)
    assert.equal(restored.valuationId, "journey-123")
})

test("seller landing persists its handoff before event dispatch, and wizard consumes it without stale draft overwrite", () => {
    const page = readFileSync(new URL("../src/app/sell/page.tsx", import.meta.url), "utf8")
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    const start = page.indexOf('const startListing = (listingType:')
    const save = page.indexOf('saved = saveSellerHandoff(', start)
    const dispatch = page.indexOf('window.dispatchEvent(new CustomEvent("carmazium:start-seller-listing"', start)
    assert.ok(start >= 0 && save > start && dispatch > save)
    assert.match(page, /if \(!saved\) \{\s*setError\(/)
    assert.match(wizard, /draftRestoreAttemptedRef\.current = true\s*clearSellerHandoff\(sessionStorage\)/)
    assert.match(wizard, /const pending = readSellerHandoff\(sessionStorage\)/)
    assert.match(wizard, /if \(!isAuthenticated\) \{\s*setShowLoginModal\(true\)/)
    assert.match(wizard, /title: sameVehicle && prev\.title \? prev\.title : \[/)
    assert.match(wizard, /listingType: pending\.listingType/)
})

test("handoff is tab-scoped, consumable and expires after twenty minutes", () => {
    const memory = new Map()
    const storage = {
        getItem: k => memory.get(k) ?? null,
        setItem: (k, v) => memory.set(k, v),
        removeItem: k => memory.delete(k),
    }
    assert.equal(saveSellerHandoff(storage, "AUCTION", {
        vrm: "AB12CDE", make: "Ford", model: "Focus", year: "2019", mileage: "50000",
    }), true)
    assert.equal(readSellerHandoff(storage).listingType, "AUCTION")
    clearSellerHandoff(storage)
    assert.equal(memory.has(SELLER_HANDOFF_KEY), false)
    const candidate = createSellerHandoff("CLASSIFIED", {
        vrm: "AB12CDE", make: "Ford", model: "Focus", year: "2019", mileage: "50000",
    }, undefined, true, 200)
    assert.equal(parseSellerHandoff(JSON.stringify(candidate), 200 + 21 * 60_000), null)
    assert.equal(parseSellerHandoff(JSON.stringify(candidate), 199), null)
    assert.equal(parseSellerHandoff(JSON.stringify({ ...candidate, vehicle: { ...candidate.vehicle, vrm: "INVALID !!!" } }), 201), null)
})

test("restored historical invalid specs require details; motorcycles never need hidden body type", () => {
    const { hasCompleteSellerVehicleSpecs } = exports
    assert.equal(hasCompleteSellerVehicleSpecs({ transmission: "MANUAL", bodyType: "SUV", vehicleType: "CAR", doors: "5", seats: "5" }, carBodies), true)
    assert.equal(hasCompleteSellerVehicleSpecs({ transmission: "", bodyType: "SUV", vehicleType: "CAR" }, carBodies), false)
    assert.equal(hasCompleteSellerVehicleSpecs({ transmission: "MANUAL", bodyType: "HGV_BOX", vehicleType: "CAR" }, carBodies), false)
    assert.equal(hasCompleteSellerVehicleSpecs({ transmission: "CVT", vehicleType: "MOTORCYCLE" }, []), true)
    assert.equal(hasCompleteSellerVehicleSpecs({ transmission: "", vehicleType: "MOTORCYCLE" }, []), false)
})

test("wizard persists guest handoff and blocks invalid restored details before submitting", () => {
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    assert.match(wizard, /saveSellerHandoff\(/)
    assert.match(wizard, /readSellerHandoff\(sessionStorage\)/)
    assert.match(wizard, /clearSellerHandoff\(sessionStorage\)/)
    assert.match(wizard, /const specsValid = hasCompleteSellerVehicleSpecs\(/)
    assert.match(wizard, /setCurrentStep\(specsValid \? 2 : 1\)/)
    assert.match(wizard, /const error = getStepValidationError\(step\)/)
    assert.ok(wizard.indexOf("const error = getStepValidationError(step)") < wizard.indexOf("setIsSubmitting(true)"))
})


const isolationSrc = readFileSync(new URL("../src/lib/sellerDraftIsolation.ts", import.meta.url), "utf8")
const isolationJs = ts.transpileModule(isolationSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
})
const isolation = {}
runInNewContext(isolationJs.outputText, {
    exports: isolation,
    require: id => {
        assert.equal(id, "./sellerVehicleSpecs")
        return exports
    },
})
test("browser drafts are scoped to separate authenticated accounts and legacy keys are never transferred", () => {
    const a = isolation.sellerDraftKeys("seller-a")
    const b = isolation.sellerDraftKeys("seller-b")
    assert.notEqual(a.draft, b.draft)
    assert.notEqual(a.hpiDraftId, b.hpiDraftId)
    assert.equal(isolation.sellerDraftKeys(""), null)
    const store = new Map([
        ["carmazium_listing_draft", "old user vehicle details"],
        ["carmazium_listing_draft_step", "4"],
        ["carmazium_hpi_draft_id", "another person's listing"],
        [a.draft, "seller A's own draft"],
    ])
    isolation.discardUnownedLegacySellerDraft({ removeItem: key => store.delete(key) })
    assert.equal(store.has("carmazium_listing_draft"), false)
    assert.equal(store.get(a.draft), "seller A's own draft")
    assert.equal(store.has(b.draft), false)
})
test("HPI return must match checkout, draft, URL and the same saved listing", () => {
    const binding = isolation.createHpiBinding("AB12 CDE", "listing-1", 1000)
    assert.equal(isolation.matchesHpiReturn(binding, "AB12CDE", "ab12 cde", "listing-1", 1001), true)
    assert.equal(isolation.matchesHpiReturn(binding, "CD34EFG", "AB12CDE", "listing-1", 1001), false)
    assert.equal(isolation.matchesHpiReturn(binding, "AB12CDE", "CD34EFG", "listing-1", 1001), false)
    assert.equal(isolation.matchesHpiReturn(binding, "AB12CDE", "AB12CDE", "listing-2", 1001), false)
    assert.equal(isolation.matchesHpiReturn(binding, "AB12CDE", "AB12CDE", "listing-1", 1000 + 3 * 3600000), false)
    assert.equal(isolation.matchesHpiReturn(null, "AB12CDE", "AB12CDE", "listing-1", 1001), false)
    assert.equal(isolation.parseHpiBinding(JSON.stringify(binding)).listingId, "listing-1")
    assert.equal(isolation.parseHpiBinding("{nope"), null)
})
test("seller wizard never writes the previous account's draft while identity changes", () => {
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    assert.match(wizard, /readyDraftOwner === user\.id && activeDraftOwnerRef\.current === user\.id/)
    assert.match(wizard, /discardUnownedLegacySellerDraft\(localStorage\)/)
    assert.match(wizard, /matchesHpiReturn\(binding, parsed\.vrm, urlVrm, savedDraftId\)/)
    assert.match(wizard, /sessionStorage\.setItem\(draftKeys\.hpiCheckout, JSON\.stringify\(binding\)\)/)
    assert.doesNotMatch(wizard, /localStorage\.getItem\('carmazium_listing_draft'\)/)
})


const declarationSource = readFileSync(new URL("../src/lib/sellerDeclarationValidation.ts", import.meta.url), "utf8")
const declarationJS = ts.transpileModule(declarationSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
})
assert.equal(declarationJS.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
const declarations = {}
runInNewContext(declarationJS.outputText, { exports: declarations })
const { getMissingSellerDeclarations, sellerDeclarationErrorMessage } = declarations
const completedDeclarations = {
    writeOffCategory: "NONE",
    stolenRecovered: false,
    hasOutstandingFinance: false,
    isLegalRegisteredKeeper: true,
    notOwnerRelationship: "",
    isDepartedSale: false,
    departedRelationship: "",
    declarationAcknowledged: true,
}

test("completed retail and auction declaration choices show no error, including valid No answers", () => {
    const missing = getMissingSellerDeclarations(completedDeclarations)
    assert.equal(missing.length, 0)
    assert.equal(sellerDeclarationErrorMessage(missing), null)
})
test("an otherwise completed seller only sees the exact missing confirmation-checkbox warning", () => {
    const missing = getMissingSellerDeclarations({ ...completedDeclarations, declarationAcknowledged: false })
    assert.deepEqual(Array.from(missing), ["confirmation checkbox"])
    assert.equal(sellerDeclarationErrorMessage(missing), "Please tick the confirmation box to continue.")
})
test("selling on behalf of another keeper is allowed only after their relationship is specified", () => {
    const ownerMissing = getMissingSellerDeclarations({
        ...completedDeclarations, isLegalRegisteredKeeper: false, notOwnerRelationship: "",
    })
    assert.deepEqual(Array.from(ownerMissing), ["relationship to the registered keeper"])
    const authorised = getMissingSellerDeclarations({
        ...completedDeclarations, isLegalRegisteredKeeper: false, notOwnerRelationship: "Family member",
    })
    assert.equal(authorised.length, 0)
    const caravan = { ...completedDeclarations, bodyType: 'CARAVAN', isLegalRegisteredKeeper: false }
    assert.deepEqual(Array.from(getMissingSellerDeclarations(caravan)), ['relationship to the caravan owner'])
    assert.equal(getMissingSellerDeclarations({ ...caravan, notOwnerRelationship: 'Family member' }).length, 0)
})
test("multiple missing declarations identify required answers without treating import No as an error", () => {
    const missing = getMissingSellerDeclarations({
        ...completedDeclarations,
        stolenRecovered: null,
        hasOutstandingFinance: null,
        declarationAcknowledged: false,
    })
    assert.deepEqual(Array.from(missing), [
        "stolen/recovered answer", "outstanding finance answer", "confirmation checkbox",
    ])
    assert.match(sellerDeclarationErrorMessage(missing), /outstanding finance answer/)
    assert.equal(getMissingSellerDeclarations({
        ...completedDeclarations, isDepartedSale: true, departedRelationship: "",
    })[0], "estate/departed-sale relationship")
})
test("both web selling methods use one accessible high-contrast native checkbox and shared validation", () => {
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    assert.match(wizard, /<input\s+id="seller-declaration-acknowledged"\s+type="checkbox"/)
    assert.match(wizard, /onChange=\{event => set\("declarationAcknowledged", event\.target\.checked\)\}/)
    assert.match(wizard, /htmlFor="seller-declaration-acknowledged"/)
    assert.match(wizard, /peer-focus-visible:outline/)
    assert.match(wizard, /border-slate-700 bg-white dark:border-slate-100 dark:bg-slate-900/)
    assert.match(wizard, /text-sm sm:text-base font-medium leading-relaxed text-\[var\(--text-primary\)\]/)
    assert.match(wizard, /missing\.push\(\.\.\.missingSellerDeclarations\)/)
    assert.match(wizard, /sellerDeclarationErrorMessage\(missingSellerDeclarations\)/)
    assert.equal((wizard.match(/id="seller-declaration-acknowledged"/g) || []).length, 1)
    assert.doesNotMatch(wizard, /onClick=\{\(\) => set\("declarationAcknowledged"/)
    assert.doesNotMatch(wizard, /Please complete all declarations above before proceeding/)
})


const auctionSrc = readFileSync(new URL("../src/lib/sellerAuctionDraft.ts", import.meta.url), "utf8")
const auctionCompiled = ts.transpileModule(auctionSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
})
assert.equal(auctionCompiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
const auctionHelper = {}
runInNewContext(auctionCompiled.outputText, { exports: auctionHelper })
const { parseSellerAuctionDraft, sellerAuctionDraftReady } = auctionHelper
const auctionFixture = {
    startTime: "NOW", reservePrice: "5500",
    startingBid: "4000", minIncrement: "100", buyItNowPrice: "",
}

test("saved auction schedule accepts a valid immediate or future start", () => {
    const parsed = parseSellerAuctionDraft(JSON.stringify(auctionFixture))
    assert.equal(parsed.reservePrice, "5500")
    assert.equal(sellerAuctionDraftReady(parsed, 1000), true)
    assert.equal(sellerAuctionDraftReady({ ...parsed, startTime: "2027-04-10T12:00:00" }, 1000), true)
})
test("missing, corrupt, expired or invalid saved auctions cannot jump to Review", () => {
    assert.equal(parseSellerAuctionDraft("{no"), null)
    assert.equal(sellerAuctionDraftReady(null, 1000), false)
    assert.equal(sellerAuctionDraftReady({ ...auctionFixture, reservePrice: "" }, 1000), false)
    assert.equal(sellerAuctionDraftReady({ ...auctionFixture, minIncrement: "-1" }, 1000), false)
    assert.equal(sellerAuctionDraftReady({ ...auctionFixture, startTime: "bad-date" }, 1000), false)
    assert.equal(sellerAuctionDraftReady({ ...auctionFixture, startTime: "1970-01-01T00:00:02" }, 10_000), false)
    assert.equal(sellerAuctionDraftReady({ ...auctionFixture, buyItNowPrice: "bad" }, 1000), false)
})
test("retail and auction draft keys are isolated between authenticated sellers", () => {
    const a = isolation.sellerDraftKeys("seller-a")
    const b = isolation.sellerDraftKeys("seller-b")
    assert.notEqual(a.auctionSchedule, b.auctionSchedule)
    assert.notEqual(a.auctionSchedule, a.draft)
})
test("web Review always gates photos, prices and auction schedule before API or payment", () => {
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    const submit = wizard.slice(wizard.indexOf("const handleSubmit = async () =>"), wizard.indexOf("setIsSubmitting(true)", wizard.indexOf("const handleSubmit = async ()")))
    assert.match(submit, /\[1, 2, 3, 4\]/)
    assert.match(submit, /\[1, 2, 3\]/)
    assert.match(submit, /getStepValidationError\(step\)/)
    assert.match(wizard, /localStorage\.setItem\(draftKeys\.auctionSchedule, JSON\.stringify\(auctionSchedule\)\)/)
    assert.match(wizard, /sellerAuctionDraftReady\(savedAuction\)/)
    assert.match(wizard, /setAuctionSchedule\(returnedAuction \?\? \{ \.\.\.EMPTY_SELLER_AUCTION_DRAFT \}\)/)
})
test("web HPI return never unlocks when backend refuses entitlement or checkout vehicle differs", () => {
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    assert.match(wizard, /status\.metadata\?\.listingId !== savedDraftId/)
    assert.match(wizard, /normalizeVehicleRegistration\(status\.metadata\?\.vrm\) !== binding\?\.vrm/)
    assert.match(wizard, /if \(!result\.applied\)/)
    const guarded = wizard.slice(wizard.indexOf("return applyHpiFee(sessionId).then(result =>"), wizard.indexOf("sessionStorage.removeItem(draftKeys.hpiCheckout)", wizard.indexOf("return applyHpiFee(sessionId).then(result =>")))
    assert.ok(guarded.indexOf("if (!result.applied)") < guarded.indexOf("setIsHpiUnlocked(true)"))
})


test("final web auction validation refuses nonnumeric prices rather than trusting parseFloat NaN", () => {
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    assert.match(wizard, /!Number\.isFinite\(Number\(auctionSchedule\.reservePrice\)\)/)
    assert.match(wizard, /!Number\.isFinite\(Number\(auctionSchedule\.startingBid\)\)/)
    assert.match(wizard, /!Number\.isFinite\(pMin\)/)
})

test("retail and auction valuations remain distinct for the same car", () => {
    const source = readFileSync(new URL("../backend/src/listings/vehicle-valuation.ts", import.meta.url), "utf8")
    const js = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const engine = {}
    runInNewContext(js.outputText, { exports: engine })
    const input = { make: "FORD", model: "FOCUS", year: 2019, mileage: 48000 }
    const base = engine.calculateVehicleValuation(input, [])
    assert.ok(Number.isFinite(base.auction.marketValue) && base.auction.marketValue > 0)
    assert.ok(base.retail.suggestedAsking > base.auction.marketValue,
        "retail asking should exceed dealer auction guide for the same vehicle")
    const adjusted = engine.applyVehicleSpecificationAdjustments(base, { ...input, condition: "GOOD", fuelType: "PETROL" })
    assert.ok(adjusted.retail.suggestedAsking > adjusted.auction.marketValue,
        "seller condition adjustment must preserve retail versus auction distinction")
})

test("the sell landing shows both channel-specific guides rather than one neutral auction price", () => {
    const page = readFileSync(new URL("../src/app/sell/page.tsx", import.meta.url), "utf8")
    assert.match(page, /Dealer auction value/)
    assert.match(page, /Suggested retail asking/)
    assert.match(page, /formatGuidePrice\(result\.valuation\.auction\.marketValue\)/)
    assert.match(page, /formatGuidePrice\(result\.valuation\.retail\.suggestedAsking\)/)
    assert.doesNotMatch(page, /Current Market Value[\s\S]{0,220}formatGuidePrice\(result\.valuation\.auction\.marketValue\)/)
})

test("the valuation card and apply button use the seller's selected channel", () => {
    const card = readFileSync(new URL("../src/components/listing/VehicleValuationCard.tsx", import.meta.url), "utf8")
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    assert.match(card, /mode === "auction"/)
    assert.match(card, /valuation\.retail\.suggestedAsking/)
    assert.match(card, /valuation\.auction\.marketValue/)
    assert.match(card, /isAuction \? "Use auction guide" : "Use retail price"/)
    const apply = wizard.slice(wizard.indexOf("function applyValuation()"), wizard.indexOf("const auctionMarketValue ="))
    assert.match(apply, /if \(isAuction\) \{/)
    assert.match(apply, /set\("priceAsking", String\(valuation\.auction\.marketValue\)\)/)
    assert.match(apply, /set\("priceAsking", String\(valuation\.retail\.suggestedAsking\)\)/)
    assert.match(apply, /reservePrice: String\(valuation\.auction\.suggestedReserve\)/)
})

test("post-valuation result presents two visible price cards with a choice for each channel", () => {
    const page = readFileSync(new URL("../src/app/sell/page.tsx", import.meta.url), "utf8")
    const section = page.slice(page.indexOf('id="sell-route-choice-title"'), page.indexOf("function SellerLanding()"))
    assert.match(section, /How would you like to sell your car\?/)
    assert.match(section, /grid grid-cols-1 gap-3 sm:grid-cols-2/)
    const auction = section.slice(section.indexOf('<article'), section.indexOf('</article>'))
    const retailStart = section.indexOf('<article', section.indexOf('</article>') + 10)
    const retail = section.slice(retailStart, section.indexOf('</article>', retailStart))
    assert.match(auction, /Dealer Auction/)
    assert.match(auction, /formatGuidePrice\(result\.valuation\.auction\.marketValue\)/)
    assert.match(auction, /startListing\("AUCTION"\)/)
    assert.match(auction, /Choose Free Auction/)
    assert.match(retail, /Retail Listing/)
    assert.match(retail, /formatGuidePrice\(result\.valuation\.retail\.suggestedAsking\)/)
    assert.match(retail, /startListing\("CLASSIFIED"\)/)
    assert.match(retail, /Choose £1 Retail/)
    assert.match(section, /You can edit your price/)
    // Both buttons use the same already-tested, vehicle-preserving handoff.
    const start = page.slice(page.indexOf('const startListing ='), page.indexOf('const hasGuide ='))
    assert.match(start, /saveSellerHandoff\(/)
    assert.match(start, /window\.dispatchEvent\(new CustomEvent\("carmazium:start-seller-listing"/)
    assert.ok(start.indexOf("saveSellerHandoff(") < start.indexOf("window.dispatchEvent("))
})


test("website listing wizard preserves the backend 24-hour quote", () => {
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    const valuationApi = readFileSync(new URL("../src/lib/valuationApi.ts", import.meta.url), "utf8")
    assert.match(wizard, /setValuation\(baseValuation\)/)
    assert.doesNotMatch(wizard, /setValuation\(applyVehicleValuationAdjustments\(/)
    assert.doesNotMatch(valuationApi, /getBrowserFallbackValuation\(/)
    assert.doesNotMatch(valuationApi, /getDeterministicFallbackValuation\(/)
    assert.match(valuationApi, /throw new Error\('VALUATION_UNAVAILABLE'\)/)
})

test("seller web MOT normalization preserves official tests and revives serialized entries", () => {
    const source = readFileSync(new URL("../src/lib/listingMotHistory.ts", import.meta.url), "utf8")
    const js = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        reportDiagnostics: true,
    })
    assert.equal(js.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
    const helperExports = {}
    runInNewContext(js.outputText, { exports: helperExports }, { filename: "listingMotHistory.js" })
    const { normalizeMotHistorySnapshot } = helperExports
    const valid = {
        completedDate: "2026-10-01 10:30:00", testResult: "PASSED",
        odometerValue: "43012", motTestNumber: "123456789012",
        defects: [{ type: "ADVISORY", text: "Tyre wearing", dangerous: false }],
    }
    const tests = [valid, JSON.stringify(valid), "corrupt", null, [], "42"]
    assert.deepEqual(JSON.parse(JSON.stringify(normalizeMotHistorySnapshot(tests))), [valid, valid])
    assert.deepEqual(JSON.parse(JSON.stringify(normalizeMotHistorySnapshot(JSON.stringify([valid])))), [valid])
    assert.equal(normalizeMotHistorySnapshot("corrupt").length, 0)
})

test("retail, auction, HPI return and shared listing mutations use the MOT compatibility guard", () => {
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    const api = readFileSync(new URL("../src/lib/listingApi.ts", import.meta.url), "utf8")
    assert.match(wizard, /motHistory: normalizeMotHistorySnapshot\(l\.motHistory\)/)
    assert.match(wizard, /motHistory: normalizeMotHistorySnapshot\(parsed\.motHistory\)/)
    assert.match(wizard, /motHistory: normalizeMotHistorySnapshot\(verifiedDraft\.motHistory\)/)
    assert.match(wizard, /set\("motHistory", normalizeMotHistorySnapshot\(r\.motHistory\)\)/)
    assert.match(wizard, /motHistory: validMotHistory\.length > 0 \? validMotHistory : undefined/)
    assert.ok((api.match(/JSON\.stringify\(withValidMotHistory\(/g) || []).length >= 4)
})

test("duplicate vehicle error gives clear, safe Retail to Auction next steps", () => {
    const source = readFileSync(new URL("../src/lib/existingListingGuidance.ts", import.meta.url), "utf8")
    const compiled = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        reportDiagnostics: true,
    })
    assert.equal(compiled.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
    const output = {}
    runInNewContext(compiled.outputText, { exports: output }, { filename: "existingListingGuidance.js" })
    const { getExistingListingGuidance } = output

    const pending = getExistingListingGuidance("This vehicle already has an existing classified listing (pending_review).")
    assert.equal(pending.heading, "Your vehicle is already listed in Retail")
    assert.equal(pending.status, "Under review")
    assert.equal(pending.href, "/dashboard/user?tab=inventory")
    assert.ok(pending.steps.join(" ").includes("Once it shows Live"))
    assert.ok(pending.steps.join(" ").includes("Put to Auction"))
    assert.ok(!pending.steps.join(" ").includes("create another listing"))

    const live = getExistingListingGuidance("This vehicle already has an existing classified listing (active).")
    assert.ok(live.steps.join(" ").includes("More options"))
    assert.ok(live.steps.join(" ").includes("Put to Auction"))
    assert.ok(live.explanation.includes("Retail listing will remain"))
    const draft = getExistingListingGuidance("This vehicle already has an existing classified listing (draft).")
    assert.ok(draft.steps.join(" ").includes("Publish"))
    assert.equal(getExistingListingGuidance("This listing had an unrelated error"), null)
})

test("Auction to Retail guidance points customers to Also Retail and requires normal payment", () => {
    const source = readFileSync(new URL("../src/lib/existingListingGuidance.ts", import.meta.url), "utf8")
    const compiled = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    })
    const output = {}
    runInNewContext(compiled.outputText, { exports: output }, { filename: "existingListingGuidance.js" })
    const auction = output.getExistingListingGuidance("This vehicle already has an existing auction listing (active).")
    assert.equal(auction.href, "/dashboard/seller/auctions")
    assert.ok(auction.steps.join(" ").includes("Also Retail"))
    assert.ok(auction.steps.join(" ").includes("Basic £1"))
    assert.ok(auction.steps.join(" ").includes("payment and review"))
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    assert.match(wizard, /getExistingListingGuidance\(submitError\)/)
    assert.match(wizard, /existingListingGuidance\.steps\.map/)
    assert.match(wizard, /href=\{existingListingGuidance\.href\}/)
    assert.match(wizard, /Keep Auction &amp; Also List Retail/)
    assert.match(wizard, /href="\/dashboard\/seller\/auctions"/)
})

test("active Auction to Retail choice keeps the auction by default and creates linked Retail directly", () => {
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    const modal = wizard.split("const RetailConversionModal = () => {")[1].split("// ─── HPI Payment Modal")[0]
    assert.match(modal, /List in Retail without losing your Auction/)
    assert.match(modal, /Option 1 · Keep both listings/)
    assert.match(modal, /Keep Auction &amp; Also List Retail/)
    assert.match(wizard, /const confirmLinkedRetail = async \(\) =>/)
    assert.match(wizard, /await alsoListRetail\(candidate\.listingId, price, tier\)/)
    assert.match(wizard, /await createListingCheckoutSession\(linkedListingId, tier\)/)
    assert.match(wizard, /Your linked Retail draft was saved, but payment could not start/)
    assert.match(modal, /onClick=\{confirmLinkedRetail\}/)
})

test("auction cancellation is deliberately secondary and needs a separate confirmation", () => {
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    const modal = wizard.split("const RetailConversionModal = () => {")[1].split("// ─── HPI Payment Modal")[0]
    assert.match(modal, /Option 2 · Replace the Auction/)
    assert.match(modal, /!confirmCancelAuction \?/)
    assert.match(modal, /setConfirmCancelAuction\(true\)/)
    assert.match(modal, /Confirm: Cancel Auction & Switch/)
    assert.match(modal, /onClick=\{confirmRetailConversion\}/)
    assert.match(modal, /Not Now — Keep Existing Auction/)
    assert.doesNotMatch(modal, /href="\/dashboard\/seller\/auctions"[^>]*Keep Auction/)
})

test('valuation price rule: low market guide is Auction, Retail is exactly 20% higher', () => {
  const valuationSource = readFileSync(new URL('../src/lib/valuationApi.ts', import.meta.url), 'utf8');
  const helper = valuationSource.split('export function alignVehicleValuationPrices(')[1]
    ?.split('export function applyVehicleValuationAdjustments(')[0];
  assert.ok(helper, 'shared client pricing helper must exist');
  const program = ts.transpileModule('export function alignVehicleValuationPrices(' + helper, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
  });
  assert.equal(program.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  const out = {};
  runInNewContext(program.outputText, { exports: out, roundMoney: (v) => Math.round(v / 50) * 50 });
  const quote = {
    low: 10000, mid: 11000, high: 12000, source: 'CARMAZIUM_MARKET',
    retail: { suggestedAsking: 10000, suggestedMinimum: 9500 },
    auction: { marketValue: 8000, openingBid: 5600, reserveLow: 7200, reserveHigh: 8000, suggestedReserve: 7600 },
  };
  const priced = out.alignVehicleValuationPrices(quote);
  assert.equal(priced.auction.marketValue, 10000);
  assert.equal(priced.retail.suggestedAsking, 12000);
  assert.equal(priced.auction.openingBid, 7000);
  assert.equal(priced.low, 10000);
  assert.equal(priced.mid, 11000);
  assert.equal(priced.high, 12000);
  assert.equal(quote.auction.marketValue, 8000, 'must not mutate stored quotes');
  assert.equal(quote.retail.suggestedAsking, 10000);
  const adjustmentSection = valuationSource.split('export function applyVehicleValuationAdjustments(')[1]?.split('export async function getVehicleValuation(')[0];
  assert.match(adjustmentSection, /return alignVehicleValuationPrices\(base\)/);
  assert.match(adjustmentSection, /const low = roundMoney\(base\.low \* factor\)/);
});

test('web guided seller wizard focuses first missing field without resetting whole page scroll', () => {
  const source = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
  assert.match(source, /const firstInvalidField = \(step = currentStep\)/)
  assert.match(source, /const focusMissingField = \(field: string\)/)
  assert.match(source, /setStepValidationMessage\(missing/)
  assert.match(source, /focusMissingField\(missing\.field\)/)
  assert.match(source, /getElementById\('listing-wizard-step-header'\)/)
  assert.match(source, /id="listing-wizard-panel"/)
  assert.match(source, /className="sticky bottom-2/)
  assert.doesNotMatch(source, /window\.scrollTo\(\{ top: 0/)
  assert.doesNotMatch(source, /if \(focusFirstTransmissionOrBodyTypeError\(\)\)/)
  for (const field of ['registration','make','model','year','location','mileage','title','description','photos','asking','minimum','start','reserve','increment','buy-now']) {
    assert.match(source, new RegExp('listing-required-' + field), 'stable missing-field target: ' + field)
  }
  const navigation = source.split('{/* Navigation */}')[1]
  assert.match(navigation, /role="alert"/)
  assert.match(navigation, /focusMissingField\(missing\.field\)/)
  assert.match(navigation, /Go to missing field/)
})

test('full-screen guided form is the default; switching to website preserves the current listing', () => {
  const source = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
  assert.match(source, /const \[guidedFullScreen, setGuidedFullScreen\] = React\.useState\(true\)/)
  assert.match(source, /if \(!sellingMethod\) setGuidedFullScreen\(true\)/)
  assert.match(source, /Continue on Website/)
  assert.match(source, /Return to Guided Full-Screen/)
  assert.match(source, /const switchWizardView = \(\) =>/)
  assert.match(source, /setGuidedFullScreen\(prev => !prev\)/)
  assert.match(source, /document\.body\.style\.overflow = 'hidden'/)
  assert.match(source, /document\.body\.style\.overflow = previous/)
  assert.match(source, /fixed inset-0 z-\[60\] overflow-y-auto/)
  const switchFn = source.split('const switchWizardView = () => {')[1].split('    /** Return the exact first unanswered input')[0]
  assert.doesNotMatch(switchFn, /setFormData\(|setCurrentStep\(|clearDraft|localStorage\.removeItem/)
})
test('web guide explains what to enter, why it matters and how to correct errors', () => {
  const source = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
  assert.match(source, /const stepGuide = currentStep === 1/)
  assert.match(source, /What to do:/)
  assert.match(source, /Why we ask:/)
  assert.match(source, /const fieldReasons: Record<string, string>/)
  assert.match(source, /Go to missing field/)
  assert.match(source, /focusMissingField\(missing\.field\)/)
  assert.match(source, /Your guide:/)
})


// Exercise the actual Next.js seller-auction pagination function, rather than
// a duplicate implementation. Extract and transpile its exported function for
// a lightweight Node test without a browser or Jest dependency.
const auctionApiSource = readFileSync(new URL("../src/lib/auctionApi.ts", import.meta.url), "utf8")
const paginationStart = auctionApiSource.indexOf("export async function getMyAuctions():")
const paginationEnd = auctionApiSource.indexOf("export async function getWonAuctions(", paginationStart)
assert.ok(paginationStart > 0 && paginationEnd > paginationStart, "seller-auction pagination function should exist")
const auctionPagerJs = ts.transpileModule(
    auctionApiSource.slice(paginationStart, paginationEnd),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText
const auctionPagerExports = {}
let auctionApiHandler = async () => { throw new Error("unconfigured pagination test response") }
runInNewContext(auctionPagerJs, {
    exports: auctionPagerExports,
    API: "",
    apiClient: (path) => auctionApiHandler(path),
})
const getCompleteSellerAuctions = auctionPagerExports.getMyAuctions

test("seller auction history includes old provisional offers beyond first page", async () => {
    const records = Array.from({ length: 57 }, (_, i) => ({
        id: "auction-" + i,
        provisionalOfferBidId: i === 55 ? "old-pending-bid" : null,
    }))
    let requests = []
    auctionApiHandler = async (path) => {
        const url = new URL(path, "http://local.test")
        const page = Number(url.searchParams.get("page"))
        const limit = Number(url.searchParams.get("limit"))
        requests.push({ page, limit })
        const data = records.slice((page - 1) * limit, page * limit)
        return { data: { data, total: records.length } }
    }
    const result = await getCompleteSellerAuctions()
    assert.equal(result.length, 57)
    assert.equal(result.find(a => a.id === "auction-55").provisionalOfferBidId, "old-pending-bid")
    assert.deepEqual(requests.map(r => r.page), [1, 2])
})

test("seller auctions fail visibly rather than silently omitting missing pages", async () => {
    auctionApiHandler = async (path) => {
        const page = Number(new URL(path, "http://local.test").searchParams.get("page"))
        return { data: { data: page === 1
            ? Array.from({ length: 50 }, (_, i) => ({ id: "item-" + i }))
            : [], total: 75 } }
    }
    await assert.rejects(getCompleteSellerAuctions(), /Incomplete auction history/)
})

test("seller auctions fail visibly on changing total or invalid pagination", async () => {
    auctionApiHandler = async (path) => {
        const page = Number(new URL(path, "http://local.test").searchParams.get("page"))
        return { data: { data: Array.from({ length: 50 }, (_, i) => ({
            id: "item-" + ((page - 1) * 50 + i),
        })), total: page === 1 ? 75 : 76 } }
    }
    await assert.rejects(getCompleteSellerAuctions(), /auctions changed while loading/)
})

test("already-published Retail lookup offers safe recovery instead of another payment", () => {
    const source = readFileSync(new URL("../src/lib/existingListingGuidance.ts", import.meta.url), "utf8")
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
    const output = {}
    runInNewContext(compiled.outputText, { exports: output, encodeURIComponent }, { filename: "existingListingGuidance.js" })
    const candidate = { listingId: "one", listingType: "CLASSIFIED", listingStatus: "ACTIVE", existingRetailListingId: "one", existingRetailSlug: "test-car" }
    const live = output.getExistingRetailCandidateGuidance(candidate)
    assert.equal(live.href, "/buy-cars/test-car")
    assert.equal(live.actionLabel, "View Live Retail Advert")
    assert.equal(live.status, "Live")
    assert.ok(live.explanation.includes("not been saved"))
    assert.equal(output.getExistingRetailCandidateGuidance({...candidate, listingStatus:"PENDING_REVIEW"}).href, "/dashboard/user?tab=cars")
    assert.equal(output.getExistingRetailCandidateGuidance({...candidate, listingType:"AUCTION", existingRetailListingId:"two"}).href, "/dashboard/user?tab=cars")
    assert.equal(output.getExistingRetailCandidateGuidance({...candidate, existingRetailListingId:null}), null)
    const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
    assert.match(wizard, /getExistingRetailCandidateGuidance\(conversion\.candidate\)/)
    assert.match(wizard, /setExistingRetailRecovery\(recovery\)/)
})
