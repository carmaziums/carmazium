"use client"

import { motLookupMessage } from "@/lib/vehicleLookupFeedback"

import * as React from "react"
import { SELL_FAQS } from "@/lib/sellFaqs"
import { SellerGuideLinks } from "@/components/blog/SellerGuideLinks"
import { Suspense } from "react"
import dynamic from "next/dynamic"
import Link from "next/link"
import type { VehicleValuation } from "@/lib/valuationApi"
import { saveSellerHandoff } from "@/lib/pendingSellerHandoff"
import { useAuth } from "@/context/AuthContext"
import { Button } from "@/components/ui/Button"
import { PageHero } from "@/components/layout/PageHero"
import {
    ArrowRight,
    BadgeCheck,
    Banknote,
    CheckCircle2,
    Gift,
    Gavel,
    Loader2,
    Lock,
    PoundSterling,
    ShieldCheck,
} from "lucide-react"
import { useRouter, useSearchParams } from "next/navigation"
import { useAnalytics } from "@/hooks/useAnalytics"
import { SELLER_FUNNEL } from "@/lib/gtm"

const ListingWizard = dynamic(
    () => import("@/components/listing/ListingWizard").then((mod) => mod.ListingWizard),
    {
        ssr: false,
        loading: () => <FormFallback />,
    },
)

type DvlaLookupResult = Awaited<ReturnType<typeof import("@/lib/dvlaApi").dvlaLookup>>

function scrollToSellerOptions() {
    document.getElementById("sell-options")?.scrollIntoView({
        behavior: "smooth",
        block: "start",
    })
}

const SELLER_BENEFITS = [
    {
        icon: Gavel,
        title: "£0 auction listing",
        text: "List in the dealer auction for free and let verified dealers compete.",
    },
    {
        icon: PoundSterling,
        title: "Retail listing for £1",
        text: "Advertise directly to buyers at the price you choose.",
    },
    {
        icon: Gift,
        title: "£100 seller incentive",
        text: "Qualifying successful auction sales can receive a £100 CarMazium incentive.",
    },
    {
        icon: Banknote,
        title: "Buyer pays you directly",
        text: "CarMazium does not hold the vehicle purchase price between buyer and seller.",
    },
]

type LandingVehiclePrefill = {
    vrm: string
    make: string
    model: string
    year: string
    mileage: string
    fuelType: string
    transmission: string
    variant: string
    bodyType: string
    driveType: string
    doors: string
    seats: string
    bhp: string
    color: string
    primaryColour: string
    engineSize: string
    euroStandard: string
    co2Emissions: string
    dateOfLastV5CIssued: string
    firstUsedDate?: string
    motStatus: string
    taxStatus: string
    motExpiryDate: string
    taxDueDate: string
    markedForExport: boolean | null
    monthOfFirstRegistration: string
    wheelplan: string
    typeApproval: string
    motHistory: unknown[]
    motHistoryStatus?: DvlaLookupResult["motHistoryStatus"]
    officialVehicleData?: import('@/lib/dvlaApi').OfficialVehicleData
}

type LandingValuationResult = {
    vehicle: LandingVehiclePrefill
    valuation: VehicleValuation
    dvlaVerified: boolean
    valuationId: string
}

function formatGuidePrice(value: number) {
    return new Intl.NumberFormat("en-GB", {
        style: "currency",
        currency: "GBP",
        maximumFractionDigits: 0,
    }).format(value)
}

function valuationHasFigures(valuation: VehicleValuation) {
    return Number.isFinite(valuation.auction.marketValue) && valuation.auction.marketValue > 0
}

function valuationQuality(valuation: VehicleValuation) {
    if (valuation.confidence === "LOW") return "low_confidence"
    if (valuation.source === "CARMAZIUM_MODEL") return "model_fallback"
    if (valuation.source === "CARMAZIUM_MODEL_PROFILE") return "model_profile"
    return "market_backed"
}

function isPlausibleVehicleModel(model: string, make: string, year: number) {
    const normalize = (value: string) =>
        value.trim().toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim()

    const normalizedModel = normalize(model)
    const normalizedMake = normalize(make)
    if (!normalizedModel || normalizedModel.length < 2) return false
    if (normalizedModel === String(year)) return false
    if (normalizedModel === normalizedMake) return false

    const modelTokens = normalizedModel.split(" ").filter(Boolean)
    const makeTokens = normalizedMake.split(" ").filter(Boolean)
    if (modelTokens.length === 1 && makeTokens.includes(modelTokens[0])) return false

    return true
}

function QuickValuationForm() {
    const { trackEvent } = useAnalytics()
    const [vrm, setVrm] = React.useState("")
    const [mileage, setMileage] = React.useState("")
    const [model, setModel] = React.useState("")
    const [manualMake, setManualMake] = React.useState("")
    const [manualModel, setManualModel] = React.useState("")
    const [manualYear, setManualYear] = React.useState("")
    const [manualMode, setManualMode] = React.useState(false)
    const [pendingVehicle, setPendingVehicle] = React.useState<DvlaLookupResult | null>(null)
    const [loading, setLoading] = React.useState(false)
    const [error, setError] = React.useState<string | null>(null)
    const [result, setResult] = React.useState<LandingValuationResult | null>(null)
    const valuationJourneyIdRef = React.useRef<string | null>(null)

    const warmValuationModules = React.useCallback(() => {
        void import("@/lib/dvlaApi")
        void import("@/lib/valuationApi")
    }, [])

    const beginValuationJourney = () => {
        const valuationId = valuationJourneyIdRef.current ?? crypto.randomUUID()
        if (!valuationJourneyIdRef.current) {
            valuationJourneyIdRef.current = valuationId
            trackEvent(SELLER_FUNNEL.VALUATION_ATTEMPTED, {
                valuation_id: valuationId,
                entry_point: "sell_landing",
            })
        }
        return valuationId
    }

    const handleValuation = async (event: React.FormEvent) => {
        event.preventDefault()

        const cleanVrm = vrm.replace(/\s/g, "").toUpperCase()
        const mileageNumber = Number(mileage.replace(/,/g, ""))

        if (!/^[A-Z0-9]{2,8}$/.test(cleanVrm)) {
            setError("Enter a valid UK registration number.")
            return
        }
        if (!Number.isFinite(mileageNumber) || mileageNumber <= 0 || mileageNumber > 1000000) {
            setError("Enter the vehicle's current mileage.")
            return
        }

        setLoading(true)
        setError(null)
        setResult(null)

        try {
            if (manualMode) {
                const make = manualMake.trim()
                const manualResolvedModel = manualModel.trim()
                const year = Number(manualYear)

                if (!make || !manualResolvedModel || !Number.isInteger(year) || year < 1950 || year > new Date().getFullYear() + 1) {
                    setError("Enter the vehicle make, model and a valid year to continue.")
                    return
                }
                if (!isPlausibleVehicleModel(manualResolvedModel, make, year)) {
                    setError("Enter the actual vehicle model, for example Corsa, Golf or Octavia.")
                    return
                }

                const valuationId = beginValuationJourney()
                const { getVehicleValuation } = await import("@/lib/valuationApi")
                const valuation = await getVehicleValuation({
                    make,
                    model: manualResolvedModel,
                    year,
                    mileage: mileageNumber,
                    valuationId,
                    registration: cleanVrm,
                })

                const hasFigures = valuationHasFigures(valuation)
                setResult({
                    valuation,
                    dvlaVerified: false,
                    valuationId,
                    vehicle: {
                        vrm: cleanVrm,
                        make,
                        model: manualResolvedModel,
                        year: String(year),
                        mileage: String(mileageNumber),
                        fuelType: "",
                        transmission: "",
                        variant: "",
                        bodyType: "",
                        driveType: "",
                        doors: "",
                        seats: "",
                        bhp: "",
                        color: "",
                        primaryColour: "",
                        engineSize: "",
                        euroStandard: "",
                        co2Emissions: "",
                        dateOfLastV5CIssued: "",
                        motStatus: "",
                        taxStatus: "",
                        motExpiryDate: "",
                        taxDueDate: "",
                        markedForExport: null,
                        monthOfFirstRegistration: "",
                        wheelplan: "",
                        typeApproval: "",
                        motHistory: [],
                    },
                })
                trackEvent(SELLER_FUNNEL.VALUATION_REQUESTED, {
                    valuation_id: valuationId,
                    entry_point: "sell_landing",
                    registration: cleanVrm,
                    mileage: mileageNumber,
                    make,
                    model: manualResolvedModel,
                    year,
                    valuation_source: valuation.source,
                    valuation_result: hasFigures ? "figures_returned" : "no_figures",
                    no_figure_reason: hasFigures ? undefined : "insufficient_market_evidence",
                    valuation_comparables: valuation.comparables,
                    valuation_quality: valuationQuality(valuation),
                    valuation_confidence: valuation.confidence,
                    valuation_confidence_score: valuation.confidenceScore,
                    valuation_low: valuation.low,
                    valuation_mid: valuation.mid,
                    valuation_high: valuation.high,
                    market_value: valuation.auction.marketValue,
                    auction_opening_bid: valuation.auction.openingBid,
                    auction_reserve_low: valuation.auction.reserveLow,
                    auction_reserve_high: valuation.auction.reserveHigh,
                    auction_suggested_reserve: valuation.auction.suggestedReserve,
                    retail_suggested_asking: valuation.retail.suggestedAsking,
                    retail_suggested_minimum: valuation.retail.suggestedMinimum,
                    live_market_status: valuation.marketEvidence?.liveUkSearchStatus,
                    dvla_verified: false,
                })
                return
            }

            // Changing the registration clears pendingVehicle, so if one is
            // present it belongs to the current VRM and can be reused without
            // another DVLA request.
            const { dvlaLookup } = await import("@/lib/dvlaApi")
            const vehicle = pendingVehicle ?? await dvlaLookup(cleanVrm)

            if (!vehicle.make || !vehicle.year) {
                throw new Error("Vehicle details could not be confirmed")
            }

            const trustedVehicleModel = vehicle.model?.trim() && isPlausibleVehicleModel(
                vehicle.model,
                vehicle.make,
                vehicle.year,
            )
                ? vehicle.model.trim()
                : ""
            const resolvedModel = (trustedVehicleModel || model).trim()

            if (!resolvedModel || !isPlausibleVehicleModel(resolvedModel, vehicle.make, vehicle.year)) {
                setPendingVehicle({ ...vehicle, model: undefined })
                setModel("")
                setError("Vehicle found. Enter the actual model, for example Corsa, Golf or Octavia, to complete the valuation.")
                return
            }

            const valuationId = beginValuationJourney()
            // Capture one stable base market value from vehicle identity and
            // mileage. Fuel, gearbox, trim, condition and other seller answers
            // adjust this base later in the listing wizard without another
            // market search.
            const { getVehicleValuation } = await import("@/lib/valuationApi")
            const valuation = await getVehicleValuation({
                make: vehicle.make,
                model: resolvedModel,
                year: vehicle.year,
                mileage: mileageNumber,
                fuelType: vehicle.fuelType,
                transmission: vehicle.transmission,
                variant: vehicle.variant,
                euroStandard: vehicle.euroStandard,
                doors: vehicle.doors,
                seats: vehicle.seats,
                valuationId,
                registration: cleanVrm,
            })

            const hasFigures = valuationHasFigures(valuation)
            setResult({
                valuation,
                dvlaVerified: true,
                valuationId,
                vehicle: {
                    vrm: cleanVrm,
                    make: vehicle.make,
                    model: resolvedModel,
                    year: String(vehicle.year),
                    mileage: String(mileageNumber),
                    fuelType: vehicle.fuelType || "",
                    transmission: vehicle.transmission || "",
                    variant: vehicle.variant || "",
                    bodyType: vehicle.bodyType || "",
                    driveType: vehicle.driveType || "",
                    doors: vehicle.doors != null ? String(vehicle.doors) : "",
                    seats: vehicle.seats != null ? String(vehicle.seats) : "",
                    bhp: vehicle.bhp != null ? String(vehicle.bhp) : "",
                    color: vehicle.colour || vehicle.primaryColour || "",
                    primaryColour: vehicle.primaryColour || vehicle.colour || "",
                    engineSize: vehicle.engineSize ? String(vehicle.engineSize) : "",
                    euroStandard: vehicle.euroStandard || "",
                    co2Emissions: vehicle.co2Emissions != null ? String(vehicle.co2Emissions) : "",
                    dateOfLastV5CIssued: vehicle.dateOfLastV5CIssued || "",
                    firstUsedDate: vehicle.firstUsedDate || "",
                    motStatus: vehicle.motStatus || "",
                    taxStatus: vehicle.taxStatus || "",
                    motExpiryDate: vehicle.motExpiryDate || "",
                    taxDueDate: vehicle.taxDueDate || "",
                    markedForExport: vehicle.markedForExport ?? null,
                    monthOfFirstRegistration: vehicle.monthOfFirstRegistration || "",
                    wheelplan: vehicle.wheelplan || "",
                    typeApproval: vehicle.typeApproval || "",
                    motHistory: vehicle.motHistory || [],
                    motHistoryStatus: vehicle.motHistoryStatus,
                    officialVehicleData: vehicle.officialVehicleData,
                },
            })
            trackEvent(SELLER_FUNNEL.VALUATION_REQUESTED, {
                valuation_id: valuationId,
                entry_point: "sell_landing",
                registration: cleanVrm,
                mileage: mileageNumber,
                make: vehicle.make,
                model: resolvedModel,
                year: vehicle.year,
                fuel_type: vehicle.fuelType || undefined,
                valuation_source: valuation.source,
                valuation_result: hasFigures ? "figures_returned" : "no_figures",
                no_figure_reason: hasFigures ? undefined : "insufficient_market_evidence",
                valuation_comparables: valuation.comparables,
                valuation_quality: valuationQuality(valuation),
                valuation_confidence: valuation.confidence,
                valuation_confidence_score: valuation.confidenceScore,
                valuation_low: valuation.low,
                valuation_mid: valuation.mid,
                valuation_high: valuation.high,
                market_value: valuation.auction.marketValue,
                auction_opening_bid: valuation.auction.openingBid,
                auction_reserve_low: valuation.auction.reserveLow,
                auction_reserve_high: valuation.auction.reserveHigh,
                auction_suggested_reserve: valuation.auction.suggestedReserve,
                retail_suggested_asking: valuation.retail.suggestedAsking,
                retail_suggested_minimum: valuation.retail.suggestedMinimum,
                live_market_status: valuation.marketEvidence?.liveUkSearchStatus,
                dvla_verified: true,
            })
            setPendingVehicle(null)
        } catch (err) {
            if (err instanceof Error && err.message === "AUTH_REDIRECT") return

            if (valuationJourneyIdRef.current) {
                trackEvent(SELLER_FUNNEL.VALUATION_FAILED, {
                    valuation_id: valuationJourneyIdRef.current,
                    entry_point: "sell_landing",
                    registration: cleanVrm,
                    mileage: mileageNumber,
                    failure_reason: err instanceof Error && err.name === "AbortError"
                        ? "timeout"
                        : "unexpected_error",
                })
            }

            setManualMode(true)
            setPendingVehicle(null)
            setError(null)
        } finally {
            setLoading(false)
        }
    }

    const startListing = (listingType: "AUCTION" | "CLASSIFIED") => {
        if (!result) return
        // The listing wizard is dynamically mounted below this hero and may not
        // be listening when the seller clicks. Persist a small, validated
        // same-tab handoff BEFORE dispatching, even for signed-in sellers.
        // This also survives the sign-in/onboarding redirect.
        let saved = false
        try {
            saved = saveSellerHandoff(
                window.sessionStorage,
                listingType,
                result.vehicle as Record<string, unknown>,
                result.valuationId,
                result.dvlaVerified,
            )
        } catch { /* sessionStorage may be disabled */ }
        if (!saved) {
            setError("We couldn't keep your vehicle details for the listing form. Please allow session storage and try again.")
            return
        }
        setError(null)
        window.dispatchEvent(new CustomEvent("carmazium:start-seller-listing", {
            detail: {
                listingType,
                vehicle: result.vehicle,
                valuation: result.valuation,
                dvlaVerified: result.dvlaVerified,
                valuationId: result.valuationId,
            },
        }))
        window.setTimeout(scrollToSellerOptions, 0)
    }

    const hasGuide = result ? valuationHasFigures(result.valuation) : false
    const needsModel = !!pendingVehicle && !pendingVehicle.model && !result
    const needsManualDetails = manualMode && !result

    return (
        <div className="mt-5 rounded-2xl border border-primary/20 bg-[var(--bg-card)] p-4 text-left shadow-[var(--shadow-card)] sm:p-5">
            <form onSubmit={handleValuation} className="space-y-3">
                <div className={`grid gap-3 sm:items-end ${needsManualDetails ? "sm:grid-cols-2 lg:grid-cols-[1fr_0.8fr_0.8fr_0.8fr_0.65fr_auto]" : needsModel ? "sm:grid-cols-[1.05fr_0.9fr_1fr_auto]" : "sm:grid-cols-[1.15fr_1fr_auto]"}`}>
                    <label className="block">
                        <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-[var(--text-muted)]">Registration</span>
                        <input
                            value={vrm}
                            onChange={(event) => {
                                setVrm(event.target.value.toUpperCase())
                                setPendingVehicle(null)
                                setModel("")
                                setManualMode(false)
                                setManualMake("")
                                setManualModel("")
                                setManualYear("")
                                setResult(null)
                                valuationJourneyIdRef.current = null
                            }}
                            inputMode="text"
                            autoComplete="off"
                            onFocus={warmValuationModules}
                            placeholder="AB12 CDE"
                            aria-label="Vehicle registration"
                            className="h-12 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-4 font-mono text-base font-black uppercase tracking-[0.12em] text-[var(--text-primary)] outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                        />
                    </label>
                    <label className="block">
                        <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-[var(--text-muted)]">Current mileage</span>
                        <input
                            value={mileage}
                            onChange={(event) => {
                                setMileage(event.target.value.replace(/[^\d,]/g, ""))
                                setResult(null)
                                valuationJourneyIdRef.current = null
                            }}
                            inputMode="numeric"
                            autoComplete="off"
                            onFocus={warmValuationModules}
                            placeholder="45,000"
                            aria-label="Current vehicle mileage"
                            className="h-12 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-4 text-base font-bold text-[var(--text-primary)] outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                        />
                    </label>
                    {needsModel && (
                        <label className="block">
                            <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-[var(--text-muted)]">Model</span>
                            <input
                                value={model}
                                onChange={(event) => {
                                    setModel(event.target.value)
                                    setResult(null)
                                    valuationJourneyIdRef.current = null
                                }}
                                autoComplete="off"
                                placeholder="e.g. Corsa"
                                aria-label="Vehicle model"
                                className="h-12 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-4 text-base font-bold text-[var(--text-primary)] outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                            />
                        </label>
                    )}
                    {needsManualDetails && (
                        <>
                            <label className="block">
                                <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-[var(--text-muted)]">Make</span>
                                <input
                                    value={manualMake}
                                    onChange={(event) => {
                                        setManualMake(event.target.value)
                                        setResult(null)
                                        valuationJourneyIdRef.current = null
                                    }}
                                    autoComplete="off"
                                    placeholder="e.g. Vauxhall"
                                    aria-label="Vehicle make"
                                    className="h-12 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-4 text-base font-bold text-[var(--text-primary)] outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                                />
                            </label>
                            <label className="block">
                                <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-[var(--text-muted)]">Model</span>
                                <input
                                    value={manualModel}
                                    onChange={(event) => {
                                        setManualModel(event.target.value)
                                        setResult(null)
                                        valuationJourneyIdRef.current = null
                                    }}
                                    autoComplete="off"
                                    placeholder="e.g. Corsa"
                                    aria-label="Manual vehicle model"
                                    className="h-12 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-4 text-base font-bold text-[var(--text-primary)] outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                                />
                            </label>
                            <label className="block">
                                <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-[var(--text-muted)]">Year</span>
                                <input
                                    value={manualYear}
                                    onChange={(event) => {
                                        setManualYear(event.target.value.replace(/[^\d]/g, "").slice(0, 4))
                                        setResult(null)
                                        valuationJourneyIdRef.current = null
                                    }}
                                    inputMode="numeric"
                                    autoComplete="off"
                                    placeholder="2016"
                                    aria-label="Vehicle year"
                                    className="h-12 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-4 text-base font-bold text-[var(--text-primary)] outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20"
                                />
                            </label>
                        </>
                    )}
                    <Button type="submit" size="lg" disabled={loading} className="h-12 w-full sm:w-auto">
                        {loading
                            ? <><Loader2 size={18} className="animate-spin" /> Valuing…</>
                            : <>{needsManualDetails ? "Value Manually" : needsModel ? "Continue Valuation" : "Get My Free Valuation"} <ArrowRight size={18} /></>}
                    </Button>
                </div>

                {needsModel && pendingVehicle && (
                    <p className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                        Vehicle found: {pendingVehicle.year} {pendingVehicle.make}. Enter the model to finish your free valuation.
                    </p>
                )}

                {needsManualDetails && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-3 text-sm text-amber-800 dark:text-amber-200">
                        <p className="font-bold">We couldn't verify {vrm.trim().toUpperCase()} through DVLA.</p>
                        <p className="mt-1">Check the registration, or enter the make, model and year above to continue with a CarMazium estimated valuation.</p>
                    </div>
                )}

                <p className="text-center text-[11px] font-semibold text-[var(--text-muted)] sm:text-left">
                    Free valuation · No obligation · Your guide price is based on vehicle details and available CarMazium market evidence.
                </p>

                {(pendingVehicle || result?.dvlaVerified) && <p role="status" className="text-sm text-[var(--text-secondary)]">{motLookupMessage(pendingVehicle ?? result!.vehicle)}</p>}
                {error && (
                    <p role="alert" className="rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-sm font-semibold text-red-500">
                        {error}
                    </p>
                )}
            </form>

            {result && (
                <section aria-labelledby="sell-route-choice-title" className="mt-5 border-t border-[var(--border-default)] pt-5">
                    <div className="mb-4">
                        <p className="text-xs font-black uppercase tracking-[0.14em] text-primary">
                            {result.vehicle.year} {result.vehicle.make} {result.vehicle.model}
                        </p>
                        <h3 id="sell-route-choice-title" className="mt-2 text-xl font-extrabold text-[var(--text-primary)] sm:text-2xl">
                            How would you like to sell your car?
                        </h3>
                        <p className="mt-1 text-sm leading-6 text-[var(--text-muted)]">
                            Compare your two selling options, then choose the one that suits you. Your vehicle details will follow you to the listing form.
                        </p>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
                        <article className="flex flex-col rounded-2xl border-2 border-orange-500/35 bg-gradient-to-br from-orange-500/[0.10] to-[var(--bg-card)] p-4 shadow-sm sm:p-5">
                            <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500/15 text-orange-600 dark:text-orange-400">
                                        <Gavel size={19} />
                                    </span>
                                    <h4 className="text-base font-extrabold text-[var(--text-primary)]">Dealer Auction</h4>
                                </div>
                                <span className="rounded-lg bg-orange-500/15 px-2 py-1 text-xs font-extrabold text-orange-700 dark:text-orange-300">FREE</span>
                            </div>
                            <p className="mt-4 text-[11px] font-black uppercase tracking-[0.12em] text-orange-700 dark:text-orange-300">
                                Dealer auction value
                            </p>
                            {hasGuide ? (
                                <p className="mt-1 text-3xl font-black tabular-nums text-[var(--text-primary)]">
                                    {formatGuidePrice(result.valuation.auction.marketValue)}
                                </p>
                            ) : (
                                <p className="mt-1 text-base font-bold text-[var(--text-primary)]">Set your own value</p>
                            )}
                            <p className="mt-2 flex-1 text-sm leading-5 text-[var(--text-secondary)]">
                                Let verified motor traders bid. Auction listing is free for sellers; you choose your reserve price.
                            </p>
                            <Button
                                type="button"
                                onClick={() => startListing("AUCTION")}
                                className="mt-5 w-full justify-center bg-orange-600 text-white hover:bg-orange-500"
                            >
                                Choose Free Auction <ArrowRight size={17} />
                            </Button>
                        </article>

                        <article className="flex flex-col rounded-2xl border-2 border-blue-500/35 bg-gradient-to-br from-blue-500/[0.10] to-[var(--bg-card)] p-4 shadow-sm sm:p-5">
                            <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-500/15 text-blue-600 dark:text-blue-400">
                                        <Banknote size={19} />
                                    </span>
                                    <h4 className="text-base font-extrabold text-[var(--text-primary)]">Retail Listing</h4>
                                </div>
                                <span className="rounded-lg bg-blue-500/15 px-2 py-1 text-xs font-extrabold text-blue-700 dark:text-blue-300">£1</span>
                            </div>
                            <p className="mt-4 text-[11px] font-black uppercase tracking-[0.12em] text-blue-700 dark:text-blue-300">
                                Suggested retail asking price
                            </p>
                            {hasGuide && Number.isFinite(result.valuation.retail.suggestedAsking) && result.valuation.retail.suggestedAsking > 0 ? (
                                <p className="mt-1 text-3xl font-black tabular-nums text-[var(--text-primary)]">
                                    {formatGuidePrice(result.valuation.retail.suggestedAsking)}
                                </p>
                            ) : (
                                <p className="mt-1 text-base font-bold text-[var(--text-primary)]">Set your own price</p>
                            )}
                            <p className="mt-2 flex-1 text-sm leading-5 text-[var(--text-secondary)]">
                                Advertise directly to retail buyers for a one-time £1 listing fee. You choose your asking price.
                            </p>
                            <Button
                                type="button"
                                onClick={() => startListing("CLASSIFIED")}
                                className="mt-5 w-full justify-center bg-blue-600 text-white hover:bg-blue-500"
                            >
                                Choose £1 Retail <ArrowRight size={17} />
                            </Button>
                        </article>
                    </div>

                    <div className="mt-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3 text-xs leading-5 text-[var(--text-secondary)]" role="status">
                        <p className="font-bold text-[var(--text-primary)]">
                            Valuation confidence: {result.valuation.confidence.toLowerCase()}
                        </p>
                        {result.valuation.valuationMethod === "SEPARATE_MARKETS" && (
                            <p className="mt-1">
                                Retail evidence: {result.valuation.channelEvidence?.retailComparableCount ?? 0} comparable prices.
                                {" "}Dealer value: {result.valuation.channelEvidence?.independentlyObservedTrade
                                    ? "based on observed auction outcomes"
                                    : "model estimate — not independently confirmed by enough auction results"}.
                            </p>
                        )}
                        {result.valuation.confidence === "LOW" && (
                            <p className="mt-1 font-semibold text-amber-700 dark:text-amber-300">
                                Limited comparable evidence. Verify the exact trim, mileage and condition before choosing a price.
                            </p>
                        )}
                    </div>
                    <p className="mt-3 text-xs leading-5 text-[var(--text-muted)]">
                        These are estimates, not guaranteed sale prices. Condition, specification and market demand affect the final amount. You can edit your price when creating the listing.
                    </p>
                </section>
            )}
        </div>
    )
}

function SellerLanding() {
    return (
        <>
            <PageHero
                compact
                className="sell-hero"
                eyebrow="Sell my car online · UK"
                title={<>Sell Your Car Online <span className="text-primary">in the UK</span></>}
                description={
                    <div className="mx-auto max-w-3xl">
                        <p className="font-bold text-[var(--text-primary)]">
                            Get a free car valuation using your registration and mileage, then sell your car through a £0 dealer auction or £1 retail listing.
                        </p>

                        <QuickValuationForm />
                        <p className="mt-4 text-center text-sm text-[var(--text-secondary)]">
                            Selling a caravan or campervan?{' '}
                            <a href="#sell-options" className="font-bold text-primary underline underline-offset-4">
                                Skip the car valuation and choose Auction or £1 Retail below
                            </a>. Choose Caravan / Campervan in the form and set your own price. Towable caravans need no registration, VIN or CRiS number; motorised campervans retain vehicle checks.
                        </p>


                        <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
                            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-3 shadow-sm">
                                <Banknote size={20} className="mx-auto mb-1.5 text-primary" />
                                <p className="text-sm font-black leading-tight text-[var(--text-primary)]">FREE Valuation</p>
                                <p className="mt-1 text-[10px] font-semibold leading-tight text-[var(--text-muted)] sm:text-xs">See what your car is worth</p>
                            </div>
                            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-3 shadow-sm">
                                <Gavel size={20} className="mx-auto mb-1.5 text-primary" />
                                <p className="text-sm font-black leading-tight text-[var(--text-primary)]">FREE Auction</p>
                                <p className="mt-1 text-[10px] font-semibold leading-tight text-[var(--text-muted)] sm:text-xs">Verified dealers compete</p>
                            </div>
                            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-3 shadow-sm">
                                <PoundSterling size={20} className="mx-auto mb-1.5 text-primary" />
                                <p className="text-sm font-black leading-tight text-[var(--text-primary)]">£1 Retail</p>
                                <p className="mt-1 text-[10px] font-semibold leading-tight text-[var(--text-muted)] sm:text-xs">Advertise directly to buyers</p>
                            </div>
                        </div>

                        <p className="mt-4 hidden text-sm leading-6 text-[var(--text-muted)] sm:block">
                            Use the free dealer auction for competitive trade bids or advertise directly to retail buyers for £1. Qualifying completed auction sales can also receive a £100 CarMazium seller incentive.
                        </p>
                    </div>
                }
                actions={
                    <Button asChild variant="outline" size="lg" className="hidden sm:inline-flex">
                        <a href="#how-selling-works">How It Works</a>
                    </Button>
                }
            />

            <section className="border-b border-[var(--border-default)] bg-[var(--bg-body)] py-10 md:py-12">
                <div className="container mx-auto max-w-6xl px-5">
                    <div className="mb-7 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm font-semibold text-[var(--text-secondary)]">
                        <span className="inline-flex items-center gap-1.5"><BadgeCheck size={17} className="text-emerald-600 dark:text-emerald-400" /> Verified dealer bidding</span>
                        <span className="inline-flex items-center gap-1.5"><ShieldCheck size={17} className="text-emerald-600 dark:text-emerald-400" /> Sell with finance outstanding</span>
                        <span className="inline-flex items-center gap-1.5"><Banknote size={17} className="text-emerald-600 dark:text-emerald-400" /> Buyer pays you directly</span>
                        <span className="inline-flex items-center gap-1.5"><CheckCircle2 size={17} className="text-emerald-600 dark:text-emerald-400" /> UK vehicle marketplace</span>
                    </div>
                    <div className="mx-auto grid max-w-5xl grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
                        {SELLER_BENEFITS.map(({ icon: Icon, title, text }) => (
                            <article key={title} className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4 text-left shadow-[var(--shadow-card)] md:p-5">
                                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><Icon size={21} /></div>
                                <h2 className="mb-1.5 text-sm font-extrabold text-[var(--text-primary)] md:text-base">{title}</h2>
                                <p className="text-xs leading-relaxed text-[var(--text-muted)] md:text-sm">{text}</p>
                            </article>
                        ))}
                    </div>

                    <div className="mx-auto mt-4 max-w-5xl rounded-2xl border border-blue-500/20 bg-blue-500/[0.06] p-4 text-left md:flex md:items-center md:justify-between md:gap-6 md:p-5">
                        <div>
                            <p className="font-black text-[var(--text-primary)]">Car on finance?</p>
                            <p className="mt-1 text-sm leading-6 text-[var(--text-muted)]">
                                You can still list it. The buyer can clear the outstanding settlement with the finance company as part of the agreed collection and handover.
                            </p>
                        </div>
                        <Button type="button" variant="outline" className="mt-3 shrink-0 md:mt-0" onClick={scrollToSellerOptions}>
                            Start Selling <ArrowRight size={16} />
                        </Button>
                    </div>
                </div>
            </section>
        </>
    )
}

function SellerEducation() {


    return (
        <section id="how-selling-works" className="scroll-mt-24 border-t border-[var(--border-default)] bg-[var(--bg-body)] py-14 md:py-20">
            <div className="container mx-auto max-w-5xl px-5">
                <div className="mx-auto mb-10 max-w-2xl text-center">
                    <p className="mb-3 text-xs font-black uppercase tracking-[0.18em] text-primary">Simple seller journey</p>
                    <h2 className="mb-3 text-3xl font-black text-[var(--text-primary)] md:text-4xl">How selling on CarMazium works</h2>
                    <p className="text-[var(--text-muted)]">Value your car first, choose the selling route that suits you, create an accurate listing, then deal directly with the successful buyer.</p>
                    <p className="mt-4 text-sm leading-6 text-[var(--text-secondary)]">
                        Want to compare your options? Read{" "}
                        <Link href="/auctions/how-it-works" className="font-bold text-primary underline underline-offset-2 hover:opacity-80">
                            how our UK dealer car auctions work
                        </Link>{" "}
                        or{" "}
                        <Link href="/pricing" className="font-bold text-primary underline underline-offset-2 hover:opacity-80">
                            check CarMazium listing fees
                        </Link>{" "}
                        before creating your advert.
                    </p>
                </div>

                <div className="mb-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {[
                        ["1", "Value Your Car", "Enter the registration and mileage to get your CarMazium estimated market value."],
                        ["2", "Choose Auction or Retail", "Use the free dealer auction or advertise retail for £1."],
                        ["3", "Create Your Vehicle Listing", "Add the vehicle details, condition, photos and your price or reserve."],
                        ["4", "Complete the Sale", "Arrange inspection and handover with the buyer and receive the vehicle payment directly."],
                    ].map(([number, title, text]) => (
                        <article key={number} className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-6">
                            <div className="mb-4 flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-sm font-black text-white">{number}</div>
                            <h3 className="mb-2 text-lg font-extrabold text-[var(--text-primary)]">{title}</h3>
                            <p className="text-sm leading-relaxed text-[var(--text-muted)]">{text}</p>
                        </article>
                    ))}
                </div>

                <section aria-labelledby="car-value-heading" className="mb-12 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-6 md:p-8">
                    <h2 id="car-value-heading" className="text-2xl font-black text-[var(--text-primary)] md:text-3xl">How much is my car worth?</h2>
                    <p className="mt-4 text-sm leading-7 text-[var(--text-secondary)]">
                        Start with your registration and current mileage in the free valuation form above. Check the vehicle details, then use the estimate as a starting point for your asking price or auction reserve. A guide value is not a guaranteed offer: buyers also consider the car&apos;s condition, history and the results of their inspection.
                    </p>
                    <div className="mt-6 grid gap-6 md:grid-cols-2">
                        <div>
                            <h3 className="font-bold text-[var(--text-primary)]">Compare the same kind of price</h3>
                            <p className="mt-2 text-sm leading-7 text-[var(--text-secondary)]">
                                A retail advert shows what a seller is asking, not what a buyer has paid. A dealer bid reflects the buyer&apos;s preparation costs and resale plans. Compare similar age, mileage, specification and condition, then decide whether you prefer a dealer auction or managing a retail sale.
                            </p>
                        </div>
                        <div>
                            <h3 className="font-bold text-[var(--text-primary)]">Prepare evidence of your car&apos;s condition</h3>
                            <p className="mt-2 text-sm leading-7 text-[var(--text-secondary)]">
                                Gather service records and describe known faults, damage and missing items accurately. Clear photographs and a complete description help buyers assess the vehicle before making an offer. Read our guide to{" "}
                                <Link href="/blog/does-service-history-affect-your-cars-value-uk-guide-2026" className="text-primary underline underline-offset-4 hover:opacity-80">how service history affects car value</Link>.
                            </p>
                        </div>
                    </div>
                    <p className="mt-6 text-sm leading-7 text-[var(--text-secondary)]">
                        Still comparing selling services? Explore{" "}
                        <Link href="/blog/carwow-alternatives-uk-2026-best-ways-to-sell-your-car" className="text-primary underline underline-offset-4 hover:opacity-80">Carwow alternatives</Link>{" "}
                        and{" "}
                        <Link href="/blog/motorway-alternatives-uk-2026-best-places-to-sell-your-car" className="text-primary underline underline-offset-4 hover:opacity-80">Motorway alternatives</Link>{" "}
                        to weigh up dealer auctions, direct buyers and retail advertising. Compare the final amount you would receive after any applicable fees, alongside collection arrangements and the work involved.
                    </p>
                </section>

                <SellerGuideLinks compact />

                <div className="mx-auto max-w-3xl">
                    <h2 className="mb-6 text-center text-2xl font-black text-[var(--text-primary)] md:text-3xl">Selling your car: common questions</h2>
                    <div className="space-y-3">
                        {SELL_FAQS.map((faq) => (
                            <details key={faq.question} className="group rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] px-5 py-4">
                                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-bold text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                                    {faq.question}
                                    <span className="text-xl leading-none text-primary transition-transform group-open:rotate-45">+</span>
                                </summary>
                                <p className="pr-8 pt-3 text-sm leading-relaxed text-[var(--text-muted)]">{faq.answer}</p>
                            </details>
                        ))}
                    </div>
                </div>
            </div>
        </section>
    )
}

function MarketingGate({ children }: { children: React.ReactNode }) {
    const searchParams = useSearchParams()
    const isResumeFlow = Boolean(
        searchParams.get("editId") ||
        searchParams.get("editSlug") ||
        searchParams.get("hpi_success") === "true" ||
        searchParams.get("sellMode") === "retail" ||
        searchParams.get("sellMode") === "auction"
    )

    if (isResumeFlow) return null
    return <>{children}</>
}

function SellContent() {
    const { profile, loading } = useAuth()
    const router = useRouter()

    if (loading) {
        return (
            <section id="sell-options" className="scroll-mt-24 flex min-h-[260px] flex-col items-center justify-center gap-3 px-6 text-center">
                <Loader2 className="animate-spin text-primary" size={40} />
                <p className="text-sm font-semibold text-[var(--text-muted)]">Loading your secure listing options…</p>
            </section>
        )
    }

    if (profile?.role === "DEALER") {
        const isStaffMember = !!((profile as any)?.dealerStaffMemberships?.length)
        const isVerified = !!profile?.dealerProfile?.isVerified || isStaffMember

        if (!isVerified) {
            return (
                <section id="sell-options" className="scroll-mt-24 flex min-h-[70vh] flex-col items-center justify-center px-6 py-20 text-center">
                    <div className="mb-8 flex h-20 w-20 items-center justify-center rounded-2xl border border-amber-500/20 bg-amber-500/10 shadow-[0_0_40px_rgba(245,158,11,0.15)]">
                        <Lock size={36} className="text-amber-500 dark:text-amber-400" />
                    </div>
                    <h2 className="mb-3 text-3xl font-black tracking-tight">Dealer Verification Required</h2>
                    <p className="mb-10 max-w-md leading-relaxed text-[var(--text-muted)]">As a dealer account, you must complete KYC verification before listing vehicles. Head to your dealer dashboard to get verified.</p>
                    <Button type="button" size="lg" onClick={() => router.push("/dashboard/dealer")}>Go to Dealer Dashboard <ArrowRight size={18} /></Button>
                </section>
            )
        }
    }

    return (
        <section id="sell-options" className="scroll-mt-24">
            <ListingWizard isDashboard={false} />
        </section>
    )
}

function FormFallback() {
    return (
        <section id="sell-options" className="scroll-mt-24 flex min-h-[260px] items-center justify-center">
            <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </section>
    )
}

function ListingSelectionLayoutFixes() {
    return (
        <style jsx global>{`
            #sell-options > div.relative.min-h-screen.pt-24.pb-12 {
                min-height: auto !important;
                padding-top: 3rem !important;
                padding-bottom: 2rem !important;
            }

            #sell-options div[class~="mt-24"][class~="grid"][class~="grid-cols-2"][class~="gap-6"][class~="text-center"] {
                display: grid !important;
                grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
                gap: 0 !important;
                margin-top: 2.25rem !important;
                margin-left: auto !important;
                margin-right: auto !important;
                max-width: 36rem;
                padding: 0.85rem 0.5rem 0.75rem;
                border: 1px solid var(--border-default);
                border-radius: 1rem;
                background: var(--bg-card);
                position: relative;
                overflow: hidden;
            }

            #sell-options div[class~="mt-24"][class~="grid"][class~="grid-cols-2"][class~="gap-6"][class~="text-center"]::before {
                content: "";
                position: absolute;
                top: 2rem;
                left: 12.5%;
                right: 12.5%;
                height: 2px;
                background: var(--border-default);
                z-index: 0;
            }

            #sell-options div[class~="mt-24"][class~="grid"][class~="grid-cols-2"][class~="gap-6"][class~="text-center"] > .glass-card {
                position: relative;
                z-index: 1;
                padding: 0.25rem !important;
                border: 0 !important;
                background: transparent !important;
                box-shadow: none !important;
                backdrop-filter: none !important;
            }

            #sell-options div[class~="mt-24"][class~="grid"][class~="grid-cols-2"][class~="gap-6"][class~="text-center"] > .glass-card > div {
                width: 2rem !important;
                height: 2rem !important;
                margin-bottom: 0.45rem !important;
                background: var(--bg-card) !important;
                border-width: 2px !important;
                border-color: rgba(237, 28, 36, 0.45) !important;
                box-shadow: 0 0 0 4px var(--bg-card);
            }

            #sell-options div[class~="mt-24"][class~="grid"][class~="grid-cols-2"][class~="gap-6"][class~="text-center"] > .glass-card p {
                font-size: 0.72rem !important;
                line-height: 1rem !important;
                font-weight: 700 !important;
            }

            @media (max-width: 480px) {
                #sell-options > div.relative.min-h-screen.pt-24.pb-12 {
                    padding-top: 2rem !important;
                    padding-bottom: 1.5rem !important;
                }

                #sell-options div[class~="mt-24"][class~="grid"][class~="grid-cols-2"][class~="gap-6"][class~="text-center"] {
                    margin-top: 1.75rem !important;
                    padding: 0.75rem 0.25rem 0.65rem;
                }

                #sell-options div[class~="mt-24"][class~="grid"][class~="grid-cols-2"][class~="gap-6"][class~="text-center"]::before {
                    top: 1.9rem;
                }

                #sell-options div[class~="mt-24"][class~="grid"][class~="grid-cols-2"][class~="gap-6"][class~="text-center"] > .glass-card p {
                    font-size: 0.66rem !important;
                    line-height: 0.9rem !important;
                }
            }
        `}</style>
    )
}

export default function SellPage() {
    return (
        <>
            <ListingSelectionLayoutFixes />

            <Suspense fallback={<SellerLanding />}>
                <MarketingGate><SellerLanding /></MarketingGate>
            </Suspense>

            <Suspense fallback={<FormFallback />}>
                <SellContent />
            </Suspense>

            <Suspense fallback={<SellerEducation />}>
                <MarketingGate><SellerEducation /></MarketingGate>
            </Suspense>
        </>
    )
}
