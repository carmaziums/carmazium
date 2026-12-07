import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import ts from "typescript"

const source = readFileSync(new URL("../src/lib/dealerBreakEven.ts", import.meta.url), "utf8")
const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText
const exports = {}
vm.runInNewContext(compiled, { exports })
const { calculateDealerBreakEven } = exports

function calculate(monthlyFixedCosts, contributionPerSale, targetMonthlySurplus = "0") {
    return calculateDealerBreakEven({ monthlyFixedCosts, contributionPerSale, targetMonthlySurplus })
}

test("the guide example needs eight sales to break even and twelve for the target surplus", () => {
    const result = calculate("6000", "750", "3000")
    assert.equal(result.valid, true)
    assert.equal(result.breakEvenSales, 8)
    assert.equal(result.targetSales, 12)
})

test("a sale short of the required contribution is never counted as enough", () => {
    const result = calculate("6000", "900", "3000")
    assert.equal(result.valid, true)
    assert.equal(result.breakEvenSales, 7)
    assert.equal(result.targetSales, 10)
    assert.equal(calculate("6000.01", "750").breakEvenSales, 9)
})

test("penny-exact boundaries avoid an unnecessary extra completed car", () => {
    const result = calculate("0.07", "0.01", "0.02")
    assert.equal(result.valid, true)
    assert.equal(result.breakEvenSales, 7)
    assert.equal(result.targetSales, 9)
    assert.equal(calculate("10.01", "5").breakEvenSales, 3)
})

test("zero overhead and an optional zero surplus remain valid", () => {
    const noCosts = calculate("0", "750", "1500")
    assert.equal(noCosts.valid, true)
    assert.equal(noCosts.breakEvenSales, 0)
    assert.equal(noCosts.targetSales, 2)
    const noSurplus = calculate("6000", "750", "0")
    assert.equal(noSurplus.targetSales, noSurplus.breakEvenSales)
})

test("zero or negative contribution cannot produce a finite positive sales target", () => {
    for (const contribution of ["0", "0.00", "-1", "-750"]) {
        const result = calculate("6000", contribution, "3000")
        assert.equal(result.valid, false)
        assert.match(result.errors.contributionPerSale, /above £0/)
        assert.equal("breakEvenSales" in result, false)
        assert.equal("targetSales" in result, false)
    }
})

test("blank and malformed figures are rejected rather than silently treated as zero", () => {
    for (const value of ["", "  ", "NaN", "Infinity", "1e3", "1,000", "12.345", "£6000"]) {
        for (const field of ["monthlyFixedCosts", "contributionPerSale", "targetMonthlySurplus"]) {
            const result = calculateDealerBreakEven({
                monthlyFixedCosts: "6000",
                contributionPerSale: "750",
                targetMonthlySurplus: "3000",
                [field]: value,
            })
            assert.equal(result.valid, false, `${field}: ${value}`)
            assert.ok(result.errors[field])
        }
    }
})

test("negative costs or targets and unsafe totals are rejected", () => {
    assert.equal(calculate("-1", "750").valid, false)
    assert.equal(calculate("6000", "750", "-1").valid, false)
    assert.equal(calculate("999999999999999999", "750").valid, false)
    assert.equal(calculate("90071992547409.90", "1", "0.02").valid, false)
})

test("ordinary whitespace and sub-pound contributions are valid without changing units", () => {
    const result = calculate(" 1.50 ", ".50", " .50 ")
    assert.equal(result.valid, true)
    assert.equal(result.breakEvenSales, 3)
    assert.equal(result.targetSales, 4)
})
