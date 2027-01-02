import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import ts from "typescript"

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8")
const helper = ts.transpileModule(read("src/lib/dealerPurchaseDetail.ts"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
})
assert.equal(helper.diagnostics?.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
const exports = {}
runInNewContext(helper.outputText, { exports, URLSearchParams }, { filename: "dealerPurchaseDetail.js" })

const purchase = {
    retailSold: true, channel: "RETAIL", purchaseStatus: "AWAITING_CONFIRMATION",
    listingId: "test-listing", vehicle: {
        title: "Volvo XC60 2017", registration: "EX17 ABC", make: "Volvo", model: "XC60",
        year: 2017,
    },
}

test("retail SOLD is never shown as awaiting purchase confirmation", () => {
    assert.equal(exports.recordedPurchaseLabel(purchase), "Purchased")
    assert.equal(exports.recordedPurchaseLabel({
        ...purchase, channel: "AUCTION", retailSold: false,
    }), "Auction won")
})

test("delivery prefill only passes vehicle fields, never seller private information", () => {
    const url = exports.purchaseDeliveryHref(purchase)
    const params = new URLSearchParams(url.split("?")[1])
    assert.equal(url.split("?")[0], "/services/delivery/new")
    assert.equal(params.get("listingId"), "test-listing")
    assert.equal(params.get("registration"), "EX17 ABC")
    assert.equal(params.get("vehicleTitle"), "Volvo XC60 2017")
    assert.equal(params.has("sellerAddress"), false)
    assert.equal(params.has("sellerEmail"), false)
})

test("buyer-scoped read endpoints enforce VIEW_PURCHASES and separate seller PII", () => {
    const svc = read("backend/src/dealers/dealers.service.ts")
    const ctrl = read("backend/src/dealers/dealers.controller.ts")
    assert.match(svc, /async getDealerPurchaseDetail\(userId: string, saleId: string, capability\?: DamageReadCapability\)/)
    assert.match(svc, /async getDealerPurchaseLookup\(userId: string, listingIds: string\[\]\)/)
    assert.match(svc, /where: \{ id: saleId, buyerId \}/)
    assert.match(svc, /assertDealerPermission\(actor, 'VIEW_PURCHASES'\)/)
    assert.match(svc, /serviceType: 'DELIVERY'/)
    assert.match(svc, /vehicles: \{ some: \{ listingId: sale\.listingId \} \}/)
    assert.match(ctrl, /@Get\('purchases\/listing-lookup'\)/)
    assert.match(ctrl, /@Get\('purchases\/:id'\)/)
    assert.match(ctrl, /@Get\('purchases\/:id\/seller'\)/)
    const detail = svc.split("async getDealerPurchaseDetail")[1].split("async getPurchaseSellerDetails")[0]
    assert.doesNotMatch(detail, /sellerEmail:|sellerPhone:|sellerAddress:/)
    assert.match(detail, /listingRecord && supportsDamageRead\(listingRecord, capability\) \? \{ listingRecord \} : \{\}/)
    const route = ctrl.split("async getDealerPurchaseDetail")[1].split("@Get('purchases/:id/inspection-notes')")[0]
    assert.match(route, /@Headers\('x-carmazium-damage-schema'\) capability\?: string/)
    assert.match(route, /getDealerPurchaseDetail\(user\.id, id, capability\)/)
})

function backendModule(path, dependencies = {}, globals = {}) {
    const loaded = { exports: {} }
    runInNewContext(ts.transpileModule(read(path), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, {
        module: loaded, exports: loaded.exports, Date, ...globals,
        require: name => {
            assert.ok(Object.hasOwn(dependencies, name), "Unexpected dependency: " + name)
            return dependencies[name]
        },
    })
    return loaded.exports
}
class ForbiddenException extends Error {}
class NotFoundException extends Error {}
const nest = { ForbiddenException, NotFoundException, BadRequestException: Error, ConflictException: Error, Logger: class {} }
const damagePolicy = backendModule("backend/src/damage/damage-model-version.ts", { "@nestjs/common": nest })
const dealerAccess = backendModule("backend/src/dealers/dealer-access.ts", {
    "@nestjs/common": nest,
    "@prisma/client": { UserRole: { DEALER: "DEALER" } },
    "./dealer-workspace-context": { requestedDealerWorkspace: () => undefined },
})
const recordPolicy = backendModule("backend/src/dealers/purchase-listing-record.ts", { "@nestjs/common": nest }, {
    process: { env: { PURCHASE_SNAPSHOTS_ENABLED: "true" } },
})
const deadlinePolicy = backendModule("backend/src/auctions/buyer-fee-deadline.ts")
const serviceTree = ts.createSourceFile("dealers.service.ts", read("backend/src/dealers/dealers.service.ts"), ts.ScriptTarget.Latest, true)
const serviceClass = serviceTree.statements.find(node => ts.isClassDeclaration(node) && node.name?.text === "DealersService")
const detailMethod = serviceClass.members.find(node => ts.isMethodDeclaration(node) && node.name.getText(serviceTree) === "getDealerPurchaseDetail")
assert.ok(detailMethod)
const getPurchaseDetail = runInNewContext(ts.transpileModule(
    "const method = ({" + detailMethod.getText(serviceTree) + "}).getDealerPurchaseDetail",
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
).outputText + "\nmethod", { ...damagePolicy, ...dealerAccess, ...recordPolicy, ...deadlinePolicy, NotFoundException })

function purchaseFixture({ stranger = false, foreignSale = false, snapshot = null } = {}) {
    const calls = []
    const sale = {
        id: "sale-1", listingId: "listing-1", soldPrice: 7500,
        createdAt: new Date("2026-10-30T16:46:00Z"), purchaseStatus: "AWAITING_CONFIRMATION",
        listing: {
            id: "listing-1", slug: "synthetic-purchase", type: "CLASSIFIED", status: "SOLD",
            title: "Synthetic vehicle", images: [], price: 8000, updatedAt: new Date("2026-11-01T12:00:00Z"),
            damageSchemaVersion: 2, damageModelId: "motorhome-v1", damageRecords: [],
            sellerEmail: "private-seller@example.test", sellerPhone: "private-phone", sellerAddress: "private-address",
        },
    }
    const prisma = {
        dealerProfile: { findUnique: async () => null },
        dealerStaff: { findFirst: async () => stranger ? null : {
            role: "FINANCE_MANAGER", dealerProfile: { id: "dealer-1", userId: "owner-1", isVerified: true },
        } },
        sale: { findFirst: async query => { calls.push(["sale", query]); return foreignSale ? null : sale } },
        purchaseListingSnapshot: { findUnique: async query => { calls.push(["snapshot", query]); return snapshot } },
        analyticsEvent: { findFirst: async () => null },
        serviceJob: { findFirst: async query => { calls.push(["delivery", query]); return null } },
    }
    return { calls, sale, read: capability => getPurchaseDetail.call({ prisma }, "staff-1", "sale-1", capability) }
}

test("actual purchase detail keeps dealership ownership and VIEW_PURCHASES ahead of advert capability", async () => {
    const stranger = purchaseFixture({ stranger: true })
    await assert.rejects(stranger.read("2"), ForbiddenException)
    assert.equal(stranger.calls.length, 0, "an advertised schema capability cannot authorize a sale read")
    const foreign = purchaseFixture({ foreignSale: true })
    await assert.rejects(foreign.read("2"), NotFoundException)
    assert.equal(foreign.calls.length, 1)
    assert.deepEqual(JSON.parse(JSON.stringify(foreign.calls[0][1].where)), { id: "sale-1", buyerId: "owner-1" })
})

test("actual current purchase record keeps obligations and private contacts separate for every client", async () => {
    const fixture = purchaseFixture()
    for (const capability of [undefined, "2", "3"]) {
        const result = await fixture.read(capability)
        assert.equal(result.id, "sale-1")
        assert.equal(result.purchasePrice, 7500)
        assert.equal(result.retailSold, true)
        assert.equal(result.buyerFee.settled, true)
        assert.equal(Object.hasOwn(result, "listingRecord"), capability === "2")
        if (capability === "2") {
            assert.equal(result.listingRecord.source, "CURRENT_LISTING")
            assert.equal(result.listingRecord.damageModelId, "motorhome-v1")
        }
        assert.doesNotMatch(JSON.stringify(result), /private-seller|private-phone|private-address|sellerEmail|sellerPhone|sellerAddress/)
        const query = fixture.calls.filter(([kind]) => kind === "sale").at(-1)[1]
        assert.doesNotMatch(JSON.stringify(query.select), /"seller"|"email"|"phone"|"address"/)
        const delivery = fixture.calls.filter(([kind]) => kind === "delivery").at(-1)[1]
        assert.deepEqual(JSON.parse(JSON.stringify(delivery.where)), {
            customerId: "owner-1", serviceType: "DELIVERY", vehicles: { some: { listingId: "listing-1" } },
        })
    }
})

test("actual immutable snapshot uses its own binding and never repairs unknown evidence from the live advert", async () => {
    const evidence = [{ id: "saved-damage", part: "tank", coords: {
        referenceSchemaVersion: 2, referenceModelId: "motorcycle-v1", surfacePoint: { fx: 0.2, fy: 0.3, fz: 0.4 },
    }, imageUrl: "https://example.test/saved-evidence.jpg" }]
    for (const binding of [
        { damageSchemaVersion: 2, damageModelId: "motorcycle-v1" },
        { damageSchemaVersion: null, damageModelId: null },
        { damageSchemaVersion: 999, damageModelId: "motorcycle-v1" },
    ]) {
        const data = { ...binding, damage: evidence }
        const before = JSON.stringify(data)
        const fixture = purchaseFixture({ snapshot: { capturedAt: new Date("2026-10-30T16:46:00Z"), data } })
        for (const capability of [undefined, "2"]) {
            const result = await fixture.read(capability)
            const visible = binding.damageSchemaVersion === null || (binding.damageSchemaVersion === 2 && capability === "2")
            assert.equal(Object.hasOwn(result, "listingRecord"), visible)
            if (visible) {
                assert.equal(result.listingRecord.source, "PURCHASE_SNAPSHOT")
                assert.equal(result.listingRecord.damageModelId, binding.damageModelId)
                assert.equal(result.listingRecord.damage, evidence)
            }
            assert.equal(result.id, "sale-1")
        }
        assert.equal(JSON.stringify(data), before)
    }
})

test("web purchase detail has all sections, action sheet and fixed mobile bottom bar", () => {
    const page = read("src/app/dashboard/dealer/purchases/[id]/page.tsx")
    for (const section of ["Purchase summary", "Seller details", "Payment and fees",
        "Documents and handover", "Delivery details",
        "Purchase summary", "Adjustments & cancellations",
        "Seller&apos;s details", "Book delivery"]) {
        assert.ok(page.includes(section), section)
    }
    assert.match(page, /fixed bottom-0 inset-x-0/)
    assert.match(page, /\/dealers\/purchases\/\$\{encodeURIComponent\(id\)\}\/seller/)
    assert.match(page, /SaleCancellationModal/)
})

test("history and won-auction pages link only to real Sale IDs", () => {
    const history = read("src/components/dealer/DealerPurchasesView.tsx")
    const won = read("src/components/dealer/DealerAuctionWinsView.tsx")
    assert.match(history, /onViewSummary=\{openPurchaseDetail\}/)
    assert.match(won, /purchases\/listing-lookup\?listingIds=/)
    assert.match(won, /purchaseId=\{purchaseByListing\[a\.listingId\]\}/)
    assert.match(won, /canViewPurchases/)
})

test("native purchase detail is gated and routes booking to typed delivery form", () => {
    const stack = read("carmazium app/carmazium app/src/navigation/MainStackNavigator.tsx")
    const detail = read("carmazium app/carmazium app/src/screens/main/DealerPurchaseDetailScreen.tsx")
    const history = read("carmazium app/carmazium app/src/screens/main/DealerPurchasesScreen.tsx")
    const job = read("carmazium app/carmazium app/src/screens/main/CreateServiceJobScreen.tsx")
    assert.match(stack, /withDealerGate\(DealerPurchaseDetailScreen, 'VIEW_PURCHASES'\)/)
    assert.match(stack, /DealerPurchaseDetail: \{ saleId: string; reconciled\?: boolean \}/)
    assert.match(history, /navigation\.navigate\('DealerPurchaseDetail', \{ saleId: item\.id, reconciled: item.reconciledPurchase \}\)/)
    assert.match(detail, /\/dealers\/purchases\/\$\{encodeURIComponent\(saleId\)\}\/seller/)
    assert.match(detail, /Book delivery/)
    assert.match(detail, /Adjustments & cancellations/)
    assert.match(job, /vehicle\.listingId && vehicle\.listingId === purchase\?\.listingId/)
    assert.match(job, /listingId: vehicle\.listingId/)
    assert.match(job, /vehicles: vehicles\.map\(vehicle =>/)
    const nativeWins = read("carmazium app/carmazium app/src/screens/seller/SellerAuctionsScreen.tsx")
    assert.match(nativeWins, /purchases\/listing-lookup\?listingIds=/)
    assert.match(nativeWins, /navigate\('DealerPurchaseDetail', \{ saleId: purchaseId \}\)/)
    assert.match(nativeWins, /canViewPurchases/)
})

test("review fixes: existing delivery job is opened, not duplicated; app honours the delivery switch", () => {
    const web = readFileSync(new URL("../src/app/dashboard/dealer/purchases/[id]/page.tsx", import.meta.url), "utf8")
    assert.match(web, /\{purchase\.delivery \? \(/)
    assert.match(web, /href=\{`\/services\/jobs\/\$\{encodeURIComponent\(purchase\.delivery\.jobId\)\}`\}/)
    assert.ok(!web.includes("Reference ${"), "no stray $ before the reference")
    const app = readFileSync(new URL("../carmazium app/carmazium app/src/screens/main/DealerPurchaseDetailScreen.tsx", import.meta.url), "utf8")
    assert.match(app, /s\.availability\?\.DELIVERY !== false/)
    assert.match(app, /if \(!deliveryAvailable\) \{/)
    assert.ok(app.includes("detail.retailSold ? 'Purchased'"))
})

test("accepted purchases keep handover pending until collection is recorded", () => {
    assert.equal(exports.purchaseHandoverLabel(purchase), "Awaiting handover confirmation")
    assert.equal(exports.purchaseHandoverLabel({ ...purchase, buyerCollectedAt: "2026-11-15T12:00:00Z" }), "Collected")
    assert.equal(exports.purchaseHandoverLabel({ ...purchase, purchaseStatus: "REVIEWING_DOCS" }), "reviewing docs")
    assert.equal(exports.purchaseHandoverLabel({ ...purchase, purchaseStatus: "CANCELLED" }), "cancelled")
})
