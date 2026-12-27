import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import vm from "node:vm"
import ts from "typescript"

const wizard = readFileSync(new URL("../src/components/listing/ListingWizard.tsx", import.meta.url), "utf8")
const sellerPage = readFileSync(new URL("../src/app/sell/page.tsx", import.meta.url), "utf8")
const buttonVariants = readFileSync(new URL("../src/components/ui/buttonVariants.ts", import.meta.url), "utf8")

const start = wizard.indexOf('data-testid="seller-mazium-description"')
const end = wizard.indexOf("</Button>", start)
assert.ok(start > 0 && end > start, "MaziuM description CTA must exist")
const cta = wizard.slice(start, end)

test("retail and auction share the MaziuM description CTA", () => {
    // /sell lazy-loads the same wizard for bundle performance. Accept the
    // actual dynamic import instead of requiring an obsolete static import.
    assert.match(sellerPage, /import\("@\/components\/listing\/ListingWizard"\)\.then\(\(mod\) => mod\.ListingWizard\)/)
    assert.match(wizard, /MaziuM description/)
    assert.doesNotMatch(cta, /Auto-generate with AI/)
    assert.equal((wizard.match(/data-testid="seller-mazium-description"/g) || []).length, 1)
})

test("description action retains consent and does not alter its API contract", () => {
    const action = wizard.slice(wizard.lastIndexOf("onClick={async () => {", start), start)
    assert.match(action, /if \(!ensureAiSharingConsent\(\)\) return/)
    assert.match(action, /aiGenerateDescription\(/)
    assert.match(action, /set\("description", res\.text\)/)
    assert.match(cta, /Dealer profiles add an introduction, location and saved warranty terms/)
    assert.match(cta, /aria-busy=\{isGeneratingDesc\}/)
})

test("button permits wrapping and fits small mobile widths", () => {
    assert.match(buttonVariants, /whitespace-normal/)
    assert.match(cta, /\bw-full min-w-0 max-w-full\b/)
    assert.match(cta, /\boverflow-hidden whitespace-normal break-words\b/)
    assert.match(cta, /\bmin-w-0 flex-1 whitespace-normal break-words/)
    assert.match(cta, /\[overflow-wrap:anywhere\]/)
    assert.match(cta, /\bh-auto\b/)
    assert.doesNotMatch(cta, /text-\[10px\]/)
})

test("light and dark modes and even the disabled state remain readable", () => {
    for (const className of [
        "border-indigo-500", "bg-indigo-50", "text-indigo-950",
        "dark:border-indigo-400", "dark:bg-indigo-950", "dark:text-indigo-50",
        "disabled:opacity-100", "disabled:border-slate-500",
        "disabled:bg-slate-100", "disabled:text-slate-900",
        "dark:disabled:border-slate-400", "dark:disabled:bg-slate-800",
        "dark:disabled:text-slate-100",
    ]) assert.ok(cta.includes(className), `missing theme or state: ${className}`)
    assert.match(cta, /Add the vehicle make, model or year above to enable MaziuM/)
    assert.match(cta, /MaziuM is drafting your description/)
})


test("MaziuM dealer copy is sourced from profile and consent uses the expanded disclosure", () => {
    const profile = readFileSync(new URL("../src/app/profile/page.tsx", import.meta.url), "utf8");
    const aiService = readFileSync(new URL("../backend/src/ai/ai.service.ts", import.meta.url), "utf8");
    const usersService = readFileSync(new URL("../backend/src/users/users.service.ts", import.meta.url), "utf8");
    assert.match(wizard, /mazium_ai_consent_v2/);
    assert.match(wizard, /Dealer profiles add an introduction, location/);
    assert.match(wizard, /Add or review your dealer warranty and introduction/);
    assert.match(wizard, /serviceHistory: formData\.serviceHistory/);
    assert.match(profile, /<DealerServicePreferences/);
    assert.doesNotMatch(profile, /financeOffered: businessForm\.financeOffered/);
    assert.match(profile, /<FinancePreference/);
    assert.match(profile, /About Your Dealership/);
    assert.doesNotMatch(profile, /We can offer or arrange finance/);
    assert.match(usersService, /warrantyOffered/);
    assert.match(usersService, /financeDetails/);
    assert.match(aiService, /sellerDealerFacts\(userId\)/);
    assert.match(aiService, /dealerDescriptionAppendix/);
});


// Exercise the production API helper and admin closures with controlled async
// responses. No model calls, listing writes or browser sessions are involved.
const adminEditor = readFileSync(new URL("../src/components/dashboard/ListingEditModal.tsx", import.meta.url), "utf8")
const aiApiSource = readFileSync(new URL("../src/lib/aiApi.ts", import.meta.url), "utf8")
const adminTree = ts.createSourceFile("ListingEditModal.tsx", adminEditor, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

function evaluateProduction(expression, context) {
    const js = ts.transpileModule("const result = " + expression + "; result", {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
    return vm.runInNewContext(js, { Error, ...context })
}

function adminValue(name, context) {
    let expression
    function visit(node) {
        if (ts.isVariableDeclaration(node) && node.name.getText(adminTree) === name) expression = node.initializer?.getText(adminTree)
        if (ts.isFunctionDeclaration(node) && node.name?.text === name) expression = node.getText(adminTree)
        ts.forEachChild(node, visit)
    }
    visit(adminTree)
    assert.ok(expression, "Production admin value must exist: " + name)
    return evaluateProduction(expression, context)
}

function adminCleanup(context) {
    let cleanup
    function visit(node) {
        if (ts.isCallExpression(node) && node.expression.getText(adminTree) === "React.useEffect") {
            const effect = node.arguments[0]
            if (effect && ts.isArrowFunction(effect) && effect.getText(adminTree).includes("getAdminListing(listingId)")) {
                cleanup = effect.body.statements?.find(statement => ts.isReturnStatement(statement) && statement.expression)?.expression
            }
        }
        ts.forEachChild(node, visit)
    }
    visit(adminTree)
    assert.ok(cleanup, "The listing load effect must clean up pending description requests")
    return evaluateProduction(cleanup.getText(adminTree), { cancelled: false, ...context })
}

function descriptionApiWith(apiClient) {
    const exports = {}
    const compiled = ts.transpileModule(aiApiSource, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
    vm.runInNewContext(compiled, {
        exports, Error,
        require: name => {
            assert.equal(name, "./apiClient")
            return { apiClient }
        },
    })
    return exports.aiGenerateDescription
}

function deferred() {
    let resolve
    let reject
    const promise = new Promise((yes, no) => { resolve = yes; reject = no })
    return { promise, resolve, reject }
}

function adminHarness({ respond = async () => ({ success: true, data: { text: "A generated vehicle description." } }), form = {}, listingId = "synthetic-listing-a" } = {}) {
    const state = {
        form: {
            make: "Example Make", model: "Example Model", year: "2020",
            mileage: "25000", features: "Parking sensors, , Heated seats",
            description: "Original description.", price: "5000",
            serviceHistory: "Seller-confirmed partial history", ...form,
        },
        listingId, busy: false, error: null, status: null,
        calls: [], events: [], saveCalls: 0,
    }
    const refs = {
        descriptionRequestRef: { current: 0 },
        descriptionInFlightRef: { current: false },
        descriptionListingRef: { current: listingId },
        currentDescriptionRef: { current: state.form.description },
        descriptionSourceRevisionRef: { current: 0 },
    }
    const setState = key => value => {
        state[key] = value
        state.events.push([key, value])
    }
    const shared = {
        ...refs,
        setEditForm: update => { state.form = update(state.form); state.events.push(["form", state.form]) },
        setDescriptionAiError: setState("error"),
        setDescriptionAiStatus: setState("status"),
        setIsGeneratingDescription: setState("busy"),
        updateListingAsAdmin: async () => { state.saveCalls++; throw new Error("Generation must not save a listing") },
        aiGenerateDescription: descriptionApiWith(async (url, options) => {
            state.calls.push({ url, options })
            return respond(state.calls.length)
        }),
    }
    shared.errorMessage = adminValue("errorMessage", {})
    shared.set = adminValue("set", shared)
    const render = () => adminValue("handleGenerateDescription", {
        ...shared,
        listingId: state.listingId,
        editForm: state.form,
        canGenerateDescription: adminValue("canGenerateDescription", { editForm: state.form }),
    })
    return {
        state, refs, render,
        set: shared.set,
        cleanup: () => adminCleanup(refs)(),
    }
}

test("shared description API sends consent and returns only trimmed usable copy", async () => {
    let seen
    const generate = descriptionApiWith(async (url, options) => {
        seen = { url, options }
        return { success: true, data: { text: "  Example vehicle description.\n " } }
    })
    const result = await generate({ make: "Example Make", aiConsentAcknowledged: false })
    assert.equal(result.text, "Example vehicle description.")
    assert.equal(seen.url, "/ai/generate-description")
    assert.equal(seen.options.method, "POST")
    assert.equal(JSON.parse(seen.options.body).aiConsentAcknowledged, true)
    assert.equal(JSON.parse(seen.options.body).make, "Example Make")
})

test("shared description API rejects empty, malformed and explicit unsuccessful results", async () => {
    for (const payload of [
        {}, { data: null }, { data: {} }, { data: { text: "" } },
        { data: { text: " \n\t" } }, { data: { text: 123 } },
        { data: { text: { unexpected: true } } },
        { success: false, data: { text: "This must not replace the draft." } },
    ]) {
        await assert.rejects(descriptionApiWith(async () => payload)({}), /current text has been kept/)
    }
    for (const payload of [null, undefined]) {
        await assert.rejects(descriptionApiWith(async () => payload)({}), /current text has been kept/)
    }
})

test("shared description API rejects old-server failure copy even with a dealer appendix", async () => {
    const legacy = [
        "Please check the vehicle specification and condition before publishing.",
        "Vehicle details are available in the listing. Please review the specification and contact the seller for any information you need.",
    ]
    for (const failure of legacy) {
        for (const suffix of ["", "\n\nExample dealer introduction.", "\r\n\r\nExample dealer introduction."]) {
            await assert.rejects(
                descriptionApiWith(async () => ({ success: true, data: { text: "  " + failure + suffix + "  " } }))({}),
                /current text has been kept/,
            )
        }
    }
})

test("admin generation updates only the description and requires an explicit later save", async () => {
    const h = adminHarness({ respond: async () => ({ data: { text: "  Fresh vehicle description.  " } }) })
    const before = { ...h.state.form }
    await h.render()()
    assert.equal(h.state.form.description, "Fresh vehicle description.")
    assert.deepEqual({ ...h.state.form, description: before.description }, before)
    assert.equal(h.state.calls.length, 1)
    assert.deepEqual(JSON.parse(h.state.calls[0].options.body).features, ["Parking sensors", "Heated seats"])
    assert.equal(h.state.busy, false)
    assert.equal(h.refs.descriptionInFlightRef.current, false)
    assert.match(h.state.status, /Review the text.*Save Changes/)
    assert.equal(h.state.error, null)
    assert.equal(h.state.saveCalls, 0)
})

test("admin reports failures and preserves every unsaved field", async () => {
    for (const respond of [
        async () => { throw new Error("Description generation is temporarily unavailable. Please try again.") },
        async () => ({ data: { text: "" } }),
        async () => ({ data: { text: "Please check the vehicle specification and condition before publishing." } }),
        async () => ({ success: false, data: { text: "Discard this response." } }),
    ]) {
        const h = adminHarness({ respond })
        const before = { ...h.state.form }
        await h.render()()
        assert.deepEqual(h.state.form, before)
        assert.ok(h.state.error)
        assert.equal(h.state.status, null)
        assert.equal(h.state.busy, false)
        assert.equal(h.refs.descriptionInFlightRef.current, false)
        assert.equal(h.state.saveCalls, 0)
    }
})

test("admin generation can retry after a failed request", async () => {
    const h = adminHarness({ respond: async attempt => {
        if (attempt === 1) throw new Error("Temporary provider outage")
        return { data: { text: "Description after retry." } }
    } })
    await h.render()()
    assert.equal(h.state.form.description, "Original description.")
    assert.match(h.state.error, /Temporary provider outage/)
    await h.render()()
    assert.equal(h.state.calls.length, 2)
    assert.equal(h.state.form.description, "Description after retry.")
    assert.equal(h.state.error, null)
    assert.equal(h.state.busy, false)
})

test("admin prevents duplicate requests before a React rerender", async () => {
    const response = deferred()
    const h = adminHarness({ respond: () => response.promise })
    const generate = h.render()
    const first = generate()
    await generate()
    assert.equal(h.state.calls.length, 1)
    assert.equal(h.state.busy, true)
    response.resolve({ data: { text: "Single generated description." } })
    await first
    assert.equal(h.state.calls.length, 1)
    assert.equal(h.state.busy, false)
})

test("admin preserves edits made while a description is being generated", async () => {
    const response = deferred()
    const h = adminHarness({ respond: () => response.promise })
    const pending = h.render()()
    h.set("description")("My newer manual correction.")
    h.set("price")("5500")
    response.resolve({ data: { text: "Older AI result that must be discarded." } })
    await pending
    assert.equal(h.state.form.description, "My newer manual correction.")
    assert.equal(h.state.form.price, "5500")
    assert.match(h.state.status, /edits have been kept/)
    assert.equal(h.state.error, null)
    assert.equal(h.state.busy, false)
})

test("admin explains missing identity and accepts any entered make, model or year", async () => {
    const empty = adminHarness({ form: { make: " \t", model: "", year: " " } })
    await empty.render()()
    assert.equal(empty.state.calls.length, 0)
    assert.equal(empty.state.busy, false)
    assert.match(empty.state.error, /Vehicle Identity/)
    for (const field of ["make", "model", "year"]) {
        const h = adminHarness({ form: { make: "", model: "", year: "", [field]: field === "year" ? "2020" : "Example" } })
        await h.render()()
        assert.equal(h.state.calls.length, 1, field)
        assert.equal(h.state.error, null, field)
    }
})

test("unmounted admin editor ignores the result and all completion state updates", async () => {
    for (const fail of [false, true]) {
        const response = deferred()
        const h = adminHarness({ respond: () => response.promise })
        const pending = h.render()()
        h.cleanup()
        const eventsBeforeCompletion = h.state.events.length
        if (fail) response.reject(new Error("Late failure"))
        else response.resolve({ data: { text: "Late description" } })
        await pending
        assert.equal(h.state.form.description, "Original description.")
        assert.equal(h.state.events.length, eventsBeforeCompletion)
        assert.equal(h.refs.descriptionInFlightRef.current, false)
    }
})

test("switching listings rejects stale success or failure without stopping a newer request", async () => {
    for (const fail of [false, true]) {
        const oldResponse = deferred()
        const newResponse = deferred()
        const h = adminHarness({ respond: attempt => attempt === 1 ? oldResponse.promise : newResponse.promise })
        const oldPending = h.render()()
        h.cleanup()
        h.state.listingId = "synthetic-listing-b"
        h.refs.descriptionListingRef.current = h.state.listingId
        h.state.form = { ...h.state.form, model: "Other Model", description: "Other listing draft." }
        h.refs.currentDescriptionRef.current = h.state.form.description
        const newPending = h.render()()
        if (fail) oldResponse.reject(new Error("Old listing failure"))
        else oldResponse.resolve({ data: { text: "Old listing result" } })
        await oldPending
        assert.equal(h.state.form.description, "Other listing draft.")
        assert.equal(h.state.error, null)
        assert.equal(h.state.status, null)
        assert.equal(h.state.busy, true)
        assert.equal(h.refs.descriptionInFlightRef.current, true)
        newResponse.resolve({ data: { text: "New listing description." } })
        await newPending
        assert.equal(h.state.form.description, "New listing description.")
        assert.equal(h.state.busy, false)
        assert.equal(h.refs.descriptionInFlightRef.current, false)
    }
})

test("admin description control is readable and announces loading, errors and success", () => {
    const begin = adminEditor.indexOf('data-testid="admin-mazium-description"')
    const finish = adminEditor.indexOf("</button>", begin)
    assert.ok(begin > 0 && finish > begin)
    const adminButton = adminEditor.slice(begin, finish)
    for (const className of [
        "bg-indigo-600", "text-white", "dark:bg-indigo-400", "dark:text-slate-950",
        "disabled:opacity-100", "disabled:bg-slate-100", "disabled:text-slate-900",
        "dark:disabled:bg-slate-800", "dark:disabled:text-slate-100",
        "whitespace-normal", "min-w-0", "focus-visible:ring-2",
    ]) assert.ok(adminButton.includes(className), "Missing accessible button style: " + className)
    assert.match(adminButton, /aria-busy=\{isGeneratingDescription\}/)
    assert.match(adminButton, /aria-describedby="admin-description-feedback"/)
    assert.match(adminEditor, /id="admin-description-feedback"/)
    assert.match(adminEditor, /role="alert"/)
    assert.match(adminEditor, /role="status"/)
    assert.match(adminEditor, /Add the vehicle make, model or year in Vehicle Identity to enable MaziuM/)
})


test("admin discards a result based on vehicle details edited during generation", async () => {
    const response = deferred()
    const h = adminHarness({ respond: () => response.promise })
    const pending = h.render()()
    h.set("mileage")("30000")
    response.resolve({ data: { text: "Outdated copy describing 25,000 miles." } })
    await pending
    assert.equal(h.state.form.mileage, "30000")
    assert.equal(h.state.form.description, "Original description.")
    assert.match(h.state.status, /edited the listing details.*edits have been kept/)
    assert.equal(h.state.error, null)
    assert.equal(h.state.busy, false)
})

const nativeSellerSource = readFileSync(new URL("../carmazium app/carmazium app/src/screens/sell/SellCarFlowScreen.tsx", import.meta.url), "utf8")
const nativeSellerTree = ts.createSourceFile("SellCarFlowScreen.tsx", nativeSellerSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

function nativeDescriptionHandler(context) {
    let handler
    function visit(node) {
        if (ts.isFunctionDeclaration(node) && node.name?.text === "handleGenerateDescription") handler = node
        ts.forEachChild(node, visit)
    }
    visit(nativeSellerTree)
    assert.ok(handler, "Production native description handler must exist")
    return evaluateProduction(handler.getText(nativeSellerTree), context)
}

function nativeHarness({ respond = async () => ({ data: { text: "Native generated description." } }), consent = true, form = {} } = {}) {
    const state = {
        description: "Native original draft.",
        busy: false, calls: [], alerts: [], consentChecks: 0, busyChanges: [],
    }
    const context = {
        make: "Example Make", model: "Example Model", year: "2020", mileage: "25000",
        fuelType: "PETROL", transmission: "AUTOMATIC", colour: "Blue",
        features: ["Parking sensors"], vrm: "", motStatus: "",
        condition: "GOOD", bodyType: "HATCHBACK", serviceHistory: "Partial",
        owners: "2", engineSize: "1.5", ...form,
        ensureSellerAiConsent: async () => { state.consentChecks++; return consent },
        setAiGenerating: busy => { state.busy = busy; state.busyChanges.push(busy) },
        setDescription: text => { state.description = text },
        Alert: { alert: (title, message) => state.alerts.push({ title, message }) },
        apiClient: async (url, options) => {
            state.calls.push({ url, options })
            return respond()
        },
    }
    return { state, generate: nativeDescriptionHandler(context) }
}

test("native description accepts wrapped and direct success with a 30-second request budget", async () => {
    for (const payload of [
        { success: true, data: { text: "  Native generated description.\n" } },
        { text: "  Native generated description.\n" },
    ]) {
        const h = nativeHarness({ respond: async () => payload })
        await h.generate()
        assert.equal(h.state.description, "Native generated description.")
        assert.equal(h.state.alerts.length, 0)
        assert.deepEqual(h.state.busyChanges, [true, false])
        assert.equal(h.state.calls.length, 1)
        assert.equal(h.state.calls[0].url, "/ai/generate-description")
        assert.equal(h.state.calls[0].options.method, "POST")
        assert.equal(h.state.calls[0].options.timeoutMs, 30000)
        const body = JSON.parse(h.state.calls[0].options.body)
        assert.equal(body.aiConsentAcknowledged, true)
        assert.equal(body.make, "Example Make")
        assert.equal(body.model, "Example Model")
        assert.equal(body.color, "Blue")
        assert.deepEqual(body.features, ["Parking sensors"])
    }
})

test("native malformed or empty description responses visibly preserve the draft", async () => {
    for (const payload of [
        null, undefined, {}, { data: null }, { data: {} },
        { data: { text: "" } }, { text: " \n\t" },
        { data: { text: 42 } }, { text: { unexpected: true } },
        { success: false, data: { text: "Do not apply this." } },
        { success: false, text: "Do not apply this either." },
    ]) {
        const h = nativeHarness({ respond: async () => payload })
        await h.generate()
        assert.equal(h.state.description, "Native original draft.")
        assert.equal(h.state.busy, false)
        assert.equal(h.state.alerts.length, 1)
        assert.equal(h.state.alerts[0].title, "Description unavailable")
        assert.match(h.state.alerts[0].message, /current text has been kept/)
    }
})

test("native rejects legacy failure responses including dealer introductions", async () => {
    for (const failure of [
        "Please check the vehicle specification and condition before publishing.",
        "Vehicle details are available in the listing. Please review the specification and contact the seller for any information you need.",
    ]) {
        for (const suffix of ["", "\n\nExample dealer.", "\r\n\r\nExample dealer."]) {
            for (const wrap of [text => ({ data: { text } }), text => ({ text })]) {
                const h = nativeHarness({ respond: async () => wrap(failure + suffix) })
                await h.generate()
                assert.equal(h.state.description, "Native original draft.")
                assert.equal(h.state.busy, false)
                assert.equal(h.state.alerts.length, 1)
                assert.match(h.state.alerts[0].message, /current text has been kept/)
            }
        }
    }
})

test("native request errors preserve text, stop loading and display recovery feedback", async () => {
    for (const failure of [new Error("Description service is temporarily unavailable. Please try again."), "Unexpected transport failure"]) {
        const h = nativeHarness({ respond: async () => { throw failure } })
        await h.generate()
        assert.equal(h.state.description, "Native original draft.")
        assert.deepEqual(h.state.busyChanges, [true, false])
        assert.equal(h.state.alerts.length, 1)
        assert.equal(h.state.alerts[0].title, "Description unavailable")
        assert.match(h.state.alerts[0].message, /Please try again/)
        if (!(failure instanceof Error)) assert.match(h.state.alerts[0].message, /current text has been kept/)
    }
})

test("native declined AI consent prevents generation without changing the draft", async () => {
    const h = nativeHarness({ consent: false })
    await h.generate()
    assert.equal(h.state.consentChecks, 1)
    assert.equal(h.state.calls.length, 0)
    assert.equal(h.state.description, "Native original draft.")
    assert.equal(h.state.busyChanges.length, 0)
    assert.equal(h.state.alerts.length, 0)
})

test("native keeps its existing make-and-model prerequisite before asking for consent", async () => {
    for (const form of [{ make: "" }, { model: "" }, { make: "", model: "" }]) {
        const h = nativeHarness({ form })
        await h.generate()
        assert.equal(h.state.calls.length, 0)
        assert.equal(h.state.consentChecks, 0)
        assert.equal(h.state.description, "Native original draft.")
        assert.equal(h.state.busyChanges.length, 0)
        assert.equal(h.state.alerts.length, 1)
        assert.equal(h.state.alerts[0].title, "Incomplete")
        assert.match(h.state.alerts[0].message, /Make & Model/)
    }
})


test("chat recognizes both contextual backend versions and safely falls back for older or unavailable health", async () => {
    const messages = Array.from({ length: 45 }, (_, index) => ({
        role: index % 2 ? "assistant" : "user",
        content: "Synthetic conversation turn " + index,
    }))
    for (const scenario of [
        { version: "context-tools-v1", contextual: true },
        { version: "context-help-v2", contextual: true },
        { version: "unknown-future-version", contextual: false },
        { unavailable: true, contextual: false },
    ]) {
        const exports = {}
        let posted
        const compiled = ts.transpileModule(aiApiSource, {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        }).outputText
        vm.runInNewContext(compiled, {
            exports, Error,
            require: name => {
                assert.equal(name, "./apiClient")
                return {
                    apiClient: async (endpoint, options) => {
                        if (endpoint === "/ai/support/health") {
                            if (scenario.unavailable) throw new Error("Health unavailable")
                            return { data: { assistantVersion: scenario.version } }
                        }
                        assert.equal(endpoint, "/ai/chat")
                        assert.equal(options.method, "POST")
                        posted = JSON.parse(options.body)
                        return { data: { text: "Synthetic reply." } }
                    },
                }
            },
        })
        const reply = await exports.aiChat(messages, "/dashboard/seller")
        assert.equal(reply.text, "Synthetic reply.")
        assert.deepEqual(posted.messages, messages.slice(scenario.contextual ? -40 : -10))
        assert.equal(posted.aiConsentAcknowledged, true)
        if (scenario.contextual) assert.equal(posted.page, "/dashboard/seller")
        else assert.equal(Object.hasOwn(posted, "page"), false)
    }
})
