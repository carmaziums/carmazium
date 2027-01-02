"use client"

import { PARTNER_DISCLOSURE, PARTNER_DISCLOSURE_SHA256 } from "@/lib/partnerDisclosure"

import { VEHICLE_FEATURES, VEHICLE_FEATURE_GROUPS } from "@/lib/vehicleFeatures"

import * as React from "react"
import { SellerFaultDeclaration } from "@/components/listing/SellerFaultDeclaration"
import { faultDeclarationError } from "@/lib/sellerFaultDeclaration"
import { Button } from "@/components/ui/Button"
import { Input } from "@/components/ui/Input"
import { Textarea } from "@/components/ui/Textarea"
import {
    Car, Camera, List, DollarSign, CheckCircle,
    ArrowRight, ArrowLeft, Loader2, Search,
    BadgeCheck, TrendingDown, Upload, Eye, X,
    Shield, Star, Sparkles, Zap, MapPin, LocateFixed, Edit, Info, Handshake, CreditCard, AlertTriangle, ChevronDown, Lock, FileText, Activity, Gavel, Clock, RotateCcw, Tag
} from "lucide-react"
import Image from "next/image"
import Link from "next/link"
import { buttonVariants } from "@/components/ui/buttonVariants"
import { ImageUpload } from "@/components/listing/ImageUpload"
import { PendingReviewModal } from "@/components/listing/PendingReviewModal"

/** Confirmation page after an auction submission (has its own URL for trackers). */
const AUCTION_SUBMITTED_URL = "/sell/auction-submitted"
import {
    createListing, formatPrice,
    type CreateListingRequest, type Listing, type ListingMotHistoryEntry, type BodyTypeValue,
    type EuroStandardValue, type VehicleTypeValue,
    createHpiCheckoutSession, createListingCheckoutSession, publishListing,
    getRetailConversionCandidate, convertAuctionToRetail, alsoListRetail,
    type RetailConversionCandidate
} from "@/lib/listingApi"
import { uploadImage } from "@/lib/supabase"
import { getSessionStatus, applyHpiFee } from "@/lib/paymentApi"
import { dvlaLookup, dvlaEnrich } from "@/lib/dvlaApi"
import { motLookupMessage } from "@/lib/vehicleLookupFeedback"
import { registrationLookupReset } from "@/lib/listingRegistrationChange"
import { listingDetailsInputIssue, isValidListingPrice } from "@/lib/listingInputValidation"
import type { OfficialVehicleData } from "@/lib/dvlaApi"
import { normalizeMotHistorySnapshot } from "@/lib/listingMotHistory"
import { getExistingListingGuidance } from "@/lib/existingListingGuidance"
import { aiGenerateDescription } from "@/lib/aiApi"
import { BODY_TYPE_ICONS, BODY_TYPE_LABELS, BODY_TYPE_KEYS, HGV_BODY_TYPE_KEYS } from "@/components/icons/BodyTypeIcons"
import { CAR_MAKES, getModelsForMake, getVariantsForModel } from "@/lib/carData"
import { useAuth } from "@/context/AuthContext"
import { useAnalytics } from "@/hooks/useAnalytics"
import { SELLER_FUNNEL, listingTypeLabel } from "@/lib/gtm"
import { VehicleDamageMapper, type DamageRecord } from "./VehicleDamageMapper"
import { useRouter, useSearchParams, usePathname } from "next/navigation"
import { parseSellPricingIntent } from "@/lib/sellPricingIntent"
import { apiClient, type ApiRequestScope } from "@/lib/apiClient"
import { getAuctionOpeningBid, getAuctionReserveGuide } from "@/lib/auctionPricing"
import { getVehicleValuation, type VehicleValuation } from "@/lib/valuationApi"
import { computeExteriorGradeFromDefectCount } from "@/lib/exteriorGrade"
import { VehicleValuationCard } from "./VehicleValuationCard"
import { normalizeSellerTransmission, normalizeSellerBodyType, normalizeVehicleRegistration, resolveSellerVehicleSpecs, hasCompleteSellerVehicleSpecs, hasSellerDraftIdentity } from "@/lib/sellerVehicleSpecs"
import { saveSellerHandoff, readSellerHandoff, clearSellerHandoff } from "@/lib/pendingSellerHandoff"
import { sellerDraftKeys, discardUnownedLegacySellerDraft, createHpiBinding, parseHpiBinding, matchesHpiReturn } from "@/lib/sellerDraftIsolation"
import { getMissingSellerDeclarations, sellerDeclarationErrorMessage } from "@/lib/sellerDeclarationValidation"
import { EMPTY_SELLER_AUCTION_DRAFT, parseSellerAuctionDraft, sellerAuctionDraftReady } from "@/lib/sellerAuctionDraft"
import { getDamageCapabilities, getDamageReport } from "@/lib/damageApi"
import { damageSchemaKind, readDamageDraftProvenance, resolveDamageDraftProvenance, type DamageCapabilities, type DamageDraftProvenance } from "@/lib/damageModelContract"
import { assertSellerDamageBinding, hydrateSellerDamageRecords, prepareSellerDamageSave, restoreSellerDamageDraft, buildSellerDamageDraft, getSellerDamageCreateFields, type SellerDamageDraftState } from "@/lib/sellerDamageEvidence"
import { assertSellerDraftVehicleIdentity, readBoundSellerDraftId } from "@/lib/sellerDraftVehicleIdentity"
import { getSellerDraftWorkspace, sellerWorkspaceDraftKeys } from "@/lib/sellerDraftWorkspace"

// ─── Types ─────────────────────────────────────────────────────────────────────

interface FormData extends DamageDraftProvenance {
    /** Browser snapshot binding only; never included in listing PATCH fields. */
    damageBoundListingId?: string
    // Step 1 — Vehicle Details (merged Identity + Specs)
    vehicleType: VehicleTypeValue
    vrm: string
    vin: string
    make: string
    model: string
    year: string
    bodyType: BodyTypeValue | ""
    location: string
    mileage: string
    fuelType: string
    transmission: string
    color: string
    doors: string
    seats: string
    engineSize: string
    bhp: string
    features: string[]
    description: string
    title: string
    // Condition & History
    condition: string
    serviceHistory: string
    mechanicalIssues: string
    electricalIssues: string
    owners: string
    isDepartedSale: boolean
    departedRelationship: string
    isImported: boolean
    // Delivery Options (Phase 15)
    deliveryAvailable: boolean
    deliveryPricePerMile: string
    deliveryMaxMiles: string
    // Extended vehicle details
    variant: string
    driveType: string
    numberOfKeys: string
    torqueNm: string
    topSpeedMph: string
    zeroTo60Mph: string
    combinedMpg: string
    extraUrbanMpg: string
    // Legal declarations (Write-Off & Compliance)
    writeOffCategory: 'CAT_A' | 'CAT_B' | 'CAT_S' | 'CAT_N' | 'NONE' | ''
    stolenRecovered: boolean | null
    hasOutstandingFinance: boolean | null
    isLegalRegisteredKeeper: boolean | null
    notOwnerRelationship: string
    declarationVersion?: string
    declarationAcknowledged: boolean
    // UK Compliance
    ulezCompliant: boolean | null
    euroStandard: EuroStandardValue | ""
    co2Emissions: string
    // DVLA extended fields
    motStatus: string
    taxStatus: string
    motExpiryDate: string
    taxDueDate: string
    markedForExport: boolean | null
    monthOfFirstRegistration: string
    wheelplan: string
    typeApproval: string
    motHistory: any[]
    officialVehicleData?: OfficialVehicleData
    firstUsedDate: string
    primaryColour?: string
    dateOfLastV5CIssued: string
    // Step 2 — Media
    images: string[]
    videoUrls: string[]
    // Step 3 — Pricing (3-tier seller evaluation)
    priceMin: string      // Lower bound — minimum the seller will accept
    priceAsking: string   // Asking price — displayed publicly on the listing
    badgeTier: 'FREE' | 'BASIC' | 'STANDARD' | 'PREMIUM'
    bannerLabel: string
    status: "DRAFT" | "ACTIVE"
    listingType: "CLASSIFIED" | "AUCTION"
}

// ─── Constants ────────────────────────────────────────────────────────────────

const PRESET_FEATURES = VEHICLE_FEATURES

const STEPS = [
    { id: 1, icon: Car, title: "Details" },
    { id: 2, icon: Camera, title: "Media" },
    { id: 3, icon: DollarSign, title: "Pricing" },
    { id: 4, icon: CheckCircle, title: "Review" },
]

const BANNER_LABELS = [
    { value: 'Special Offer',       color: 'bg-primary/90' },
    { value: 'Limited Time Offer',  color: 'bg-rose-600/90' },
    { value: 'Manager\'s Special',  color: 'bg-amber-600/90' },
    { value: 'Below Market Value',  color: 'bg-emerald-600/90' },
    { value: 'Weekend Deal',        color: 'bg-violet-600/90' },
    { value: '5% Discount',         color: 'bg-emerald-600/90' },
    { value: '10% Discount',        color: 'bg-emerald-600/90' },
    { value: '15% Discount',        color: 'bg-emerald-600/90' },
    { value: 'Save £500',           color: 'bg-emerald-600/90' },
    { value: 'Save £1,000',         color: 'bg-emerald-600/90' },
] as const

const RELATIONSHIP_OPTIONS = [
    { value: 'Son',              label: 'Son' },
    { value: 'Daughter',         label: 'Daughter' },
    { value: 'Sibling',          label: 'Sibling' },
    { value: 'Spouse',           label: 'Spouse' },
    { value: 'Executor of Will', label: 'Executor of Will' },
    { value: 'Solicitor',        label: 'Solicitor' },
    { value: 'Other',            label: 'Other' },
] as const

const NOT_OWNER_RELATIONSHIP_OPTIONS = [
    { value: 'Family member',                    label: 'Family member' },
    { value: 'Friend',                            label: 'Friend' },
    { value: 'Employer',                          label: 'Employer' },
    { value: "Selling with owner's permission",   label: "Selling with owner's permission" },
    { value: 'Other',                             label: 'Other' },
] as const

const INITIAL_FORM: FormData = {
    damageSchemaVersion: 1, damageModelId: null,
    vehicleType: "CAR", vrm: "", vin: "", make: "", model: "", year: "", bodyType: "", location: "",
    mileage: "", fuelType: "", transmission: "", color: "",
    doors: "", seats: "", engineSize: "", bhp: "",
    features: [], description: "", title: "",
    condition: "", serviceHistory: "", mechanicalIssues: "", electricalIssues: "", owners: "", isDepartedSale: false, departedRelationship: "", isImported: false,
    deliveryAvailable: false, deliveryPricePerMile: '', deliveryMaxMiles: '',
    variant: "", driveType: "", numberOfKeys: "",
    torqueNm: "", topSpeedMph: "", zeroTo60Mph: "", combinedMpg: "", extraUrbanMpg: "",
    writeOffCategory: "", stolenRecovered: null, hasOutstandingFinance: null, isLegalRegisteredKeeper: null, notOwnerRelationship: "", declarationAcknowledged: false,
    ulezCompliant: null, euroStandard: "", co2Emissions: "",
    motStatus: "", taxStatus: "", motExpiryDate: "", taxDueDate: "",
    markedForExport: null, monthOfFirstRegistration: "",
    wheelplan: "", typeApproval: "", motHistory: [],
    firstUsedDate: "",
    primaryColour: "",
    dateOfLastV5CIssued: "",
    images: [],
    videoUrls: [],
    priceMin: "", priceAsking: "", badgeTier: 'BASIC', bannerLabel: "", status: "DRAFT", listingType: "CLASSIFIED",
}

function getValuationBaseKey(data: Partial<FormData>, excludeListingId?: string | null) {
    return [
        String(data.vrm || '').replace(/\s/g, '').toUpperCase(),
        String(data.make || '').trim().toUpperCase(),
        String(data.model || '').trim().toUpperCase(),
        String(data.year || '').trim(),
        String(data.mileage || '').replace(/[^0-9]/g, ''),
        excludeListingId || '',
    ].join('|')
}

function getBodyTypeKeysForVehicleType(vehicleType: VehicleTypeValue): readonly BodyTypeValue[] {
    if (vehicleType === 'HGV') return HGV_BODY_TYPE_KEYS
    if (vehicleType === 'CAR') return BODY_TYPE_KEYS
    return []
}


// ─── Helpers ──────────────────────────────────────────────────────────────────

function addHours(isoString: string, hours: number): string {
    const d = new Date(new Date(isoString).getTime() + hours * 60 * 60 * 1000)
    return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function SelectField({
    id, label, value, onChange, options, required = false, error = false, errorMessage
}: {
    id?: string; label: string; value: string; onChange: (v: string) => void
    options: { value: string; label: string }[]; required?: boolean; error?: boolean; errorMessage?: string
}) {
    const inputId = React.useId()
    return (
        <div id={id} className="space-y-2 scroll-mt-28">
            <label htmlFor={inputId} className="text-sm font-bold uppercase text-[var(--text-muted)]">{label}{required && " *"}</label>
            <select
                id={inputId}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                aria-invalid={error || undefined}
                className={`w-full h-10 rounded-md border bg-[var(--bg-input)] px-3 text-base md:text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary ${error ? 'border-red-500' : 'border-[var(--border-default)]'}`}
            >
                <option value="">Select {label.toLowerCase()}</option>
                {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            {error && errorMessage && (
                <p className="text-xs font-semibold text-red-400" role="alert">{errorMessage}</p>
            )}
        </div>
    )
}
// ─── Info Tooltip ─────────────────────────────────────────────────────────────

function InfoTooltip({ text }: { text: string }) {
    return (
        <span className="relative group/tip inline-flex items-center ml-1 cursor-help">
            <Info size={12} className="text-[var(--text-muted)] group-hover/tip:text-blue-400 transition-colors" />
            <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-64 rounded-lg bg-[var(--bg-input)] border border-[var(--border-default)] px-3 py-2.5 text-xs text-[var(--text-secondary)] leading-relaxed shadow-xl opacity-0 invisible group-hover/tip:opacity-100 group-hover/tip:visible transition-all duration-200 z-50 pointer-events-none">
                {text}
                <span className="absolute top-full left-1/2 -translate-x-1/2 -mt-px border-4 border-transparent border-t-slate-800" />
            </span>
        </span>
    )
}

// ─── Optional HPI Section ─────────────────────────────────────────────────────

function HpiBaitSection({ isUnlocked, onUnlock }: { isUnlocked: boolean, onUnlock: () => void }) {
    if (isUnlocked) {
        // Payment succeeded, but the report itself is prepared by our team
        // after review — nothing has actually been checked yet at this point,
        // so this must not claim a clean result before one exists.
        return (
            <div className="mt-8 relative overflow-hidden rounded-xl border border-blue-500/30 bg-blue-500/10 p-4 flex flex-col items-center text-center">
                 <div className="flex items-center gap-3">
                     <Clock className="text-blue-400" size={20} />
                     <h3 className="text-base font-bold text-blue-300">Vehicle History Report Requested</h3>
                 </div>
                 <p className="text-xs text-[var(--text-muted)] mt-1">Our team will prepare your vehicle history report during review.</p>
            </div>
        )
    }

    return (
        <div className="mt-8">
            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] overflow-hidden flex flex-col md:flex-row shadow-2xl">
                {/* Left side: Image with blur */}
                <div className="relative w-full md:w-2/5 aspect-[4/3] md:aspect-auto cursor-pointer group" onClick={onUnlock}>
                    <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-950">
                        <Shield size={108} className="text-blue-300/25" />
                    </div>
                    <div className="absolute inset-0 bg-slate-900/30 group-hover:bg-slate-900/10 transition-colors" />
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none gap-2">
                        <div className="bg-white/10 backdrop-blur-md p-4 rounded-full text-white shadow-neon border border-white/20">
                            <Lock size={28} />
                        </div>
                        <span className="text-white font-bold tracking-wider text-sm drop-shadow-md">CLICK TO UNLOCK</span>
                    </div>
                </div>

                {/* Right side: Content */}
                <div className="p-6 md:p-8 flex-1 flex flex-col justify-center text-center md:text-left">
                    <div className="flex items-center justify-center md:justify-start gap-3 mb-3">
                        <Shield className="text-blue-400 shrink-0" size={32} />
                        <h3 className="text-[var(--text-primary)] font-bold text-xl">Vehicle History Check</h3>
                    </div>
                    
                    <p className="text-[var(--text-secondary)] mb-6 leading-relaxed">
                        Add a CarMazium vehicle history report if you want extra reassurance for buyers. It is optional and does not block publishing.
                    </p>
                    
                    <div className="flex flex-col items-center md:items-start gap-3 mt-auto">
                        <Button type="button" onClick={onUnlock} className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold px-8 py-6 text-base shadow-neon shrink-0 w-full sm:w-auto border-0">
                            Request Vehicle History Report (Optional)
                        </Button>
                        <p className="text-xs text-[var(--text-muted)] italic flex items-center gap-1.5">
                            <BadgeCheck size={14} className="text-emerald-400" />
                            Optional for both Auction and Retail listings
                        </p>
                    </div>
                </div>
            </div>
        </div>
    )
}

// ─── Component ────────────────────────────────────────────────────────────────

export function ListingWizard({ isDashboard = false }: { isDashboard?: boolean }) {
    const { user, profile, loading: authLoading } = useAuth()
    const pathname = usePathname()
    const damageWorkspace = getSellerDraftWorkspace(user?.id || '', pathname || '')
    const [accountNoticeState, setAccountNoticeState] = React.useState<{userId:string;accepted:boolean}|null>(null);
    const accountNoticeRoute = accountNoticeState?.userId === user?.id && !!accountNoticeState;
    React.useEffect(() => {
        let active = true;
        setAccountNoticeState(null);
        if (user?.id) apiClient<{data:{accountNotice?:{accepted:boolean}|null}}>('/legal/terms/status')
            .then(r => {if(active && r.data.accountNotice) setAccountNoticeState({userId:user.id,accepted:r.data.accountNotice.accepted});})
            .catch(() => {});
        return () => {active = false;};
    }, [user?.id]);

    const { trackEvent } = useAnalytics()
    const router = useRouter()

    const aiConsentKey = profile?.id ? `mazium_ai_consent_v2:${profile.id}` : null
    const hasAiSharingConsent = React.useCallback(() => {
        if (typeof window === "undefined" || !aiConsentKey) return false
        return window.localStorage.getItem(aiConsentKey) === "accepted"
    }, [aiConsentKey])

    const ensureAiSharingConsent = React.useCallback(() => {
        if (!aiConsentKey) return false
        if (hasAiSharingConsent()) return true
        const accepted = window.confirm(
            "AI data sharing\n\nMaziuM sends your vehicle details, including registration where available, to OpenAI. For dealer accounts, CarMazium separately adds your saved business introduction, general location and dealer-stated warranty terms. Direct contact details are excluded. Review all text before publishing.\n\nDo you consent to this AI processing?"
        )
        if (accepted) {
            window.localStorage.setItem(aiConsentKey, "accepted")
        }
        return accepted
    }, [hasAiSharingConsent, aiConsentKey])

    const [currentStep, setCurrentStep] = React.useState(1)
    const [formData, setFormData] = React.useState<FormData>(INITIAL_FORM)
    const lookupRequestRef = React.useRef(0)
    // Tracks "the user explicitly chose Other" independently of whether the
    // field has anything typed in it yet — deriving that purely from the
    // field being non-empty meant picking Other (which resets the field to
    // "") made the custom input immediately un-render itself, so "Other"
    // silently did nothing and the dropdown snapped back to the placeholder.
    const [manualMakeEntry, setManualMakeEntry] = React.useState(false)
    const [manualModelEntry, setManualModelEntry] = React.useState(false)
    const [manualVariantEntry, setManualVariantEntry] = React.useState(false)
    const [featureSearch, setFeatureSearch] = React.useState("")
    const [sellingMethod, setSellingMethod] = React.useState<"list" | null>(null)
    const [showLoginModal, setShowLoginModal] = React.useState(false)
    const [pendingReview, setPendingReview] = React.useState<{ title: string; onContinue: () => void } | null>(null)
    const [isSubmitting, setIsSubmitting] = React.useState(false)
    const [submitError, setSubmitError] = React.useState<string | null>(null)
    const [dvlaLoading, setDvlaLoading] = React.useState(false)
    const [dvlaError, setDvlaError] = React.useState<string | null>(null)
    const [dvlaSuccess, setDvlaSuccess] = React.useState(false)
    const [motFeedback, setMotFeedback] = React.useState<string | null>(null)
    const [geoLoading, setGeoLoading] = React.useState(false)
    const [isGeneratingDesc, setIsGeneratingDesc] = React.useState(false)
    const [baseValuation, setBaseValuation] = React.useState<VehicleValuation | null>(null)
    const [valuation, setValuation] = React.useState<VehicleValuation | null>(null)
    const valuationBaseKeyRef = React.useRef<string | null>(null)
    const [valuationLoading, setValuationLoading] = React.useState(false)
    const [valuationError, setValuationError] = React.useState<string | null>(null)
    // A non-PII journey key links a valuation to a later listing submission.
    // Keep it outside FormData so it never becomes vehicle/listing data.
    const valuationJourneyIdRef = React.useRef<string | null>(null)
    // The server freezes the market base against this journey + identity key.
    // Changing mileage, registration, model or edit target starts a new base.
    const valuationJourneyBaseKeyRef = React.useRef<string | null>(null)
    const [retailConversion, setRetailConversion] = React.useState<{
        candidate: RetailConversionCandidate
        payload: CreateListingRequest
    } | null>(null)
    const [isConvertingToRetail, setIsConvertingToRetail] = React.useState(false)
    const [isCreatingLinkedRetail, setIsCreatingLinkedRetail] = React.useState(false)
    const [confirmCancelAuction, setConfirmCancelAuction] = React.useState(false)
    const [retailActionError, setRetailActionError] = React.useState<string | null>(null)

    // HPI Payment State
    const [showHpiModal, setShowHpiModal] = React.useState(false)
    const [isHpiUnlocked, setIsHpiUnlocked] = React.useState(false)
    const [existingAuctionStatus, setExistingAuctionStatus] = React.useState<string | null>(null)
    const [isVerifyingHpiPayment, setIsVerifyingHpiPayment] = React.useState(false)
    const [hpiVerifyError, setHpiVerifyError] = React.useState<string | null>(null)
    const [isProcessingPayment, setIsProcessingPayment] = React.useState(false)
    const [draftListingId, setDraftListingId] = React.useState<string | null>(null)
    const [damageImageCount, setDamageImageCount] = React.useState(0)
    const [damageRecords, setDamageRecords] = React.useState<DamageRecord[]>([])
    const [damageEntryPending, setDamageEntryPending] = React.useState(false)
    const [damageEditLoaded, setDamageEditLoaded] = React.useState(false)
    const [damageEditTarget, setDamageEditTarget] = React.useState<{ editId: string; bodyType: string } | null>(null)
    const [damageLoading, setDamageLoading] = React.useState(false)
    const [damageRetryCount, setDamageRetryCount] = React.useState(0)
    const [damageCapabilities, setDamageCapabilities] = React.useState<DamageCapabilities | null>(null)
    const [damageCapabilitiesLoaded, setDamageCapabilitiesLoaded] = React.useState(false)
    const [damageCapabilitiesError, setDamageCapabilitiesError] = React.useState<string | null>(null)
    const [damageCapabilitiesRetry, setDamageCapabilitiesRetry] = React.useState(0)
    const [damageOrigin, setDamageOrigin] = React.useState<'pending' | 'fresh' | 'restored' | 'server'>('pending')
    const [damageVersionChosen, setDamageVersionChosen] = React.useState(false)
    const [damageServerBinding, setDamageServerBinding] = React.useState<DamageDraftProvenance | null>(null)
    const [damageReadOnlyReason, setDamageReadOnlyReason] = React.useState<string | undefined>()
    const [damageRawProvenance, setDamageRawProvenance] = React.useState<SellerDamageDraftState['rawProvenance']>({})
    const [resumeDamageDraftId, setResumeDamageDraftId] = React.useState<string | null>(null)
    const [damageEditorKey, setDamageEditorKey] = React.useState(0)
    const [hpiReturnEditId, setHpiReturnEditId] = React.useState<string | null>(null)
    const [hpiReturnEditSlug, setHpiReturnEditSlug] = React.useState<string | null>(null)
    const hasLocalDamageEvidenceRef = React.useRef(false)
    const damageBoundListingIdRef = React.useRef<string | null>(null)
    const damageSubmissionCompleteRef = React.useRef(false)
    const damageJourneyGenerationRef = React.useRef(0)
    const currentDamageOwnerRef = React.useRef(user?.id ?? null)
    const currentDamageWorkspaceRef = React.useRef(damageWorkspace)
    currentDamageOwnerRef.current = user?.id ?? null
    currentDamageWorkspaceRef.current = damageWorkspace
    const damageState: SellerDamageDraftState = {
        damageSchemaVersion: formData.damageSchemaVersion,
        damageModelId: formData.damageModelId,
        records: damageRecords,
        rawProvenance: damageRawProvenance,
        readOnlyReason: damageReadOnlyReason,
    }

    // A response started for another account or abandoned vehicle cannot attach
    // its evidence, draft ID or checkout to the new form.
    const captureDamageJourney = () => {
        const owner = currentDamageOwnerRef.current
        const workspace = currentDamageWorkspaceRef.current
        const generation = damageJourneyGenerationRef.current
        const current = () => Boolean(owner && currentDamageOwnerRef.current === owner
            && activeDraftOwnerRef.current === owner && damageJourneyGenerationRef.current === generation
            && currentDamageWorkspaceRef.current === workspace && activeDraftWorkspaceRef.current === workspace
            && getSellerDraftWorkspace(owner) === workspace)
        const assertCurrent = () => { if (!current()) throw new Error('This listing session changed. Reopen your current draft before continuing.') }
        const requestScope: ApiRequestScope = { ownerId: owner ?? '', workspace, isCurrent: current }
        return {
            current, assertCurrent, requestScope,
            run: async <T,>(operation: () => Promise<T>): Promise<T> => {
                assertCurrent()
                const result = await operation()
                assertCurrent()
                return result
            },
        }
    }

    const resetDamageJourney = () => {
        damageJourneyGenerationRef.current += 1
        lookupRequestRef.current += 1
        hasLocalDamageEvidenceRef.current = false
        damageBoundListingIdRef.current = null
        damageSubmissionCompleteRef.current = false
        setDamageRecords([])
        setDamageEntryPending(false)
        setDamageEditLoaded(false)
        setDamageEditTarget(null)
        setDamageLoading(false)
        setDamageServerBinding(null)
        setDamageReadOnlyReason(undefined)
        setDamageRawProvenance({})
        setDamageOrigin('pending')
        setDamageVersionChosen(false)
        setDamageEditorKey(value => value + 1)
        setResumeDamageDraftId(null)
        setRetailConversion(null)
        setRetailActionError(null)
        setIsConvertingToRetail(false)
        setIsCreatingLinkedRetail(false)
        setIsSubmitting(false)
        setPendingReview(null)
        setDraftListingId(null)
        setIsHpiUnlocked(false)
        setExistingAuctionStatus(null)
        setIsProcessingPayment(false)
        setIsVerifyingHpiPayment(false)
        setShowHpiModal(false)
        setHpiVerifyError(null)
        setHpiReturnEditId(null)
        setHpiReturnEditSlug(null)
    }

    React.useEffect(() => {
        let cancelled = false
        setDamageCapabilitiesLoaded(false)
        setDamageCapabilitiesError(null)
        getDamageCapabilities().then(value => { if (!cancelled) setDamageCapabilities(value) })
            .catch(() => { if (!cancelled) {
                setDamageCapabilities(null)
                setDamageCapabilitiesError('The vehicle condition form could not be prepared. Your details are kept; please retry.')
            } })
            .finally(() => { if (!cancelled) setDamageCapabilitiesLoaded(true) })
        return () => { cancelled = true }
    }, [damageCapabilitiesRetry])
    const [hasAttemptedNext, setHasAttemptedNext] = React.useState(false)
    const [auctionSchedule, setAuctionSchedule] = React.useState({ ...EMPTY_SELLER_AUCTION_DRAFT })


    // Edit mode — detect from URL params
    const searchParams = useSearchParams()
    const draftRestoreAttemptedRef = React.useRef(false)
    const activeDraftOwnerRef = React.useRef<string | null>(null)
    const activeDraftWorkspaceRef = React.useRef<string | null>(null)
    const [readyDraftOwner, setReadyDraftOwner] = React.useState<string | null>(null)
    const [readyDraftWorkspace, setReadyDraftWorkspace] = React.useState<string | null>(null)
    const draftKeys = React.useMemo(
        () => sellerWorkspaceDraftKeys(user?.id || "", damageWorkspace) ?? sellerWorkspaceDraftKeys("not-authenticated", damageWorkspace)!,
        [user?.id, damageWorkspace],
    )
    // Reset in-memory details *before* another authenticated account can restore
    // or autosave a draft. Unattributable legacy drafts cannot be assigned safely.
    React.useEffect(() => {
        if (authLoading) return
        const nextOwner = user?.id || null
        if (activeDraftOwnerRef.current === nextOwner && activeDraftWorkspaceRef.current === damageWorkspace) return
        activeDraftOwnerRef.current = nextOwner
        activeDraftWorkspaceRef.current = damageWorkspace
        setReadyDraftOwner(nextOwner)
        setReadyDraftWorkspace(damageWorkspace)
        draftRestoreAttemptedRef.current = false
        resetDamageJourney()
        quickSellModeAppliedRef.current = null
        setFormData({ ...INITIAL_FORM })
        setAuctionSchedule({ ...EMPTY_SELLER_AUCTION_DRAFT })
        setSellingMethod(null)
        setCurrentStep(1)
        setDraftListingId(null)
        setHasAttemptedNext(false)
        setBaseValuation(null)
        setValuation(null)
        valuationJourneyIdRef.current = null
        valuationJourneyBaseKeyRef.current = null
        if (nextOwner) discardUnownedLegacySellerDraft(localStorage)
    }, [user?.id, authLoading, damageWorkspace])
    const quickSellModeAppliedRef = React.useRef<string | null>(null)
    const editId = searchParams.get('editId') || hpiReturnEditId
    const editSlug = searchParams.get('editSlug') || hpiReturnEditSlug
    const [editLoading, setEditLoading] = React.useState(false)
    const [videoUrlInput, setVideoUrlInput] = React.useState("")
    const [videoUrlError, setVideoUrlError] = React.useState("")

    React.useEffect(() => {
        if (!damageCapabilitiesLoaded || editId || damageOrigin === 'pending' || damageOrigin === 'server') return
        if (damageOrigin === 'fresh' && !damageVersionChosen) {
            if (!damageCapabilities) return
            setFormData(previous => ({ ...previous, ...resolveDamageDraftProvenance({
                kind: 'fresh', capabilities: damageCapabilities,
                vehicleType: previous.vehicleType, bodyType: previous.bodyType,
            }) }))
            setDamageVersionChosen(true)
            return
        }
        // The schema of a restored browser draft is fixed. An unbound local v2
        // draft may finish choosing its shape before it has any damage evidence.
        if (formData.damageSchemaVersion !== 2 || damageServerBinding || damageRecords.length || !damageCapabilities || damageReadOnlyReason) return
        const selected = resolveDamageDraftProvenance({ kind: 'fresh',
            capabilities: { ...damageCapabilities, activeSchemaVersion: 2 },
            vehicleType: formData.vehicleType, bodyType: formData.bodyType,
        })
        if (selected.damageModelId !== formData.damageModelId) {
            setFormData(previous => ({ ...previous, damageModelId: selected.damageModelId }))
            setDamageRawProvenance({ ...selected })
        }
    }, [damageCapabilitiesLoaded, damageCapabilities, editId, damageOrigin, damageVersionChosen,
        formData.damageSchemaVersion, formData.damageModelId, formData.vehicleType, formData.bodyType,
        damageServerBinding, damageRecords.length, damageReadOnlyReason])

    // Departed sale — ephemeral UI state for dropdown + freetext
    const [departedRelSelect, setDepartedRelSelect] = React.useState<string>('')
    const [departedRelOther, setDepartedRelOther] = React.useState<string>('')

    // Not the legal registered keeper — ephemeral UI state for dropdown + freetext
    const [notOwnerRelSelect, setNotOwnerRelSelect] = React.useState<string>('')
    const [notOwnerRelOther, setNotOwnerRelOther] = React.useState<string>('')

    // Pre-fill form when editing an existing listing
    React.useEffect(() => {
        if (!editId || authLoading || !user?.id || searchParams.get('hpi_success') === 'true') return
        let cancelled = false
        setEditLoading(true)
        setDamageEditLoaded(false)
        setDamageEditTarget(null)
        setDamageRecords([])
        setDamageEntryPending(false)
        setDamageServerBinding(null)
        setDamageOrigin('server')
        setDamageReadOnlyReason(undefined)
        setDamageRawProvenance({})
        hasLocalDamageEvidenceRef.current = false
        setDamageEditorKey(value => value + 1)
        apiClient<{ data: any }>(`/listings/${editSlug || editId}`, { cache: 'no-store' })
            .then(res => {
                if (cancelled) return
                const l = res.data
                if (!l || l.id !== editId) throw new Error('Listing identity mismatch')
                assertSellerDamageBinding(l, l)
                const binding = readDamageDraftProvenance(l)
                setDamageServerBinding(binding)
                setDamageVersionChosen(true)
                setDamageEditorKey(value => value + 1)
                setFormData(prev => ({
                    ...prev,
                    ...binding,
                    declarationAcknowledged: false,
                    declarationVersion: undefined,
                    vrm: l.vrm || '',
                    make: l.make || '',
                    model: l.model || '',
                    year: l.year ? String(l.year) : '',
                    mileage: l.mileage ? String(l.mileage) : '',
                    fuelType: l.fuelType || '',
                    transmission: normalizeSellerTransmission(l.transmission),
                    color: l.color || '',
                    bodyType: normalizeSellerBodyType(l.bodyType, getBodyTypeKeysForVehicleType(l.vehicleType || 'CAR')),
                    doors: l.doors ? String(l.doors) : '',
                    seats: l.seats ? String(l.seats) : '',
                    engineSize: l.engineSize ? String(l.engineSize) : '',
                    bhp: l.bhp ? String(l.bhp) : '',
                    features: l.features || [],
                    description: l.description || '',
                    title: l.title || '',
                    condition: l.condition || '',
                    location: l.location || '',
                    motStatus: l.motStatus || '',
                    taxStatus: l.taxStatus || '',
                    motExpiryDate: l.motExpiryDate || '',
                    taxDueDate: l.taxDueDate || '',
                    monthOfFirstRegistration: l.monthOfFirstRegistration || '',
                    euroStandard: l.euroStandard || '',
                    co2Emissions: l.co2Emissions != null ? String(l.co2Emissions) : '',
                    ulezCompliant: l.ulezCompliant ?? null,
                    markedForExport: l.markedForExport ?? null,
                    wheelplan: l.wheelplan || '',
                    typeApproval: l.typeApproval || '',
                    firstUsedDate: l.firstUsedDate || '',
                    dateOfLastV5CIssued: l.dateOfLastV5CIssued || '',
                    motHistory: normalizeMotHistorySnapshot(l.motHistory),
                    officialVehicleData: l.officialVehicleData ?? undefined,
                    images: l.images || [],
                    videoUrls: l.videoUrls || [],
                    priceMin: l.priceMin ? String(l.priceMin) : '',
                    priceAsking: l.price ? String(l.price) : '',
                    status: l.status === 'ACTIVE' ? 'ACTIVE' : 'DRAFT',
                    badgeTier: l.badgeTier || 'BASIC',
                    // Fields missing from original prefill
                    vin: l.vin || '',
                    vehicleType: l.vehicleType || 'CAR',
                    isImported: l.isImported ?? false,
                    stolenRecovered: l.stolenRecovered ?? null,
                    hasOutstandingFinance: l.hasOutstandingFinance ?? null,
                    isLegalRegisteredKeeper: l.isLegalRegisteredKeeper ?? null,
                    writeOffCategory: (l.writeOffCategory || 'NONE') as FormData['writeOffCategory'],
                    listingType: (l.type || 'CLASSIFIED') as 'CLASSIFIED' | 'AUCTION',
                    serviceHistory: l.serviceHistory || '',
                    mechanicalIssues: l.mechanicalIssues || '',
                    electricalIssues: l.electricalIssues || '',
                    owners: l.owners ? String(l.owners) : '',
                    variant: l.variant || '',
                    driveType: l.driveType || '',
                    numberOfKeys: l.numberOfKeys != null ? String(l.numberOfKeys) : '',
                    torqueNm: l.torqueNm ? String(l.torqueNm) : '',
                    topSpeedMph: l.topSpeedMph ? String(l.topSpeedMph) : '',
                    zeroTo60Mph: l.zeroTo60Mph ? String(l.zeroTo60Mph) : '',
                    combinedMpg: l.combinedMpg ? String(l.combinedMpg) : '',
                    extraUrbanMpg: l.extraUrbanMpg ? String(l.extraUrbanMpg) : '',
                    isDepartedSale: l.isDepartedSale ?? false,
                    departedRelationship: l.departedRelationship || '',
                    notOwnerRelationship: l.notOwnerRelationship || '',
                    bannerLabel: l.bannerLabel || '',
                    deliveryAvailable: l.deliveryAvailable ?? false,
                    deliveryPricePerMile: l.deliveryPricePerMile ? String(l.deliveryPricePerMile) : '',
                    deliveryMaxMiles: l.deliveryMaxMiles ? String(l.deliveryMaxMiles) : '',
                }))
                // Jump straight to step 1 (already pre-filled)
                setIsHpiUnlocked(!!l.hpiReport)
                setDvlaSuccess(true)
                setMotFeedback(null)
                setExistingAuctionStatus(l.auction?.status ?? null)
                if (l.type === 'AUCTION') {
                    const now = Date.now()
                    const auctionStart = l.auction?.startTime ? new Date(l.auction.startTime) : null
                    setAuctionSchedule({
                        startTime: auctionStart && auctionStart.getTime() > now
                            ? auctionStart.toISOString().slice(0, 16)
                            : 'NOW',
                        reservePrice: l.auction?.reservePrice ? String(l.auction.reservePrice) : '',
                        startingBid: l.auction?.startingBid ? String(l.auction.startingBid) : '',
                        minIncrement: l.auction?.minIncrement ? String(l.auction.minIncrement) : '100',
                        buyItNowPrice: l.auction?.buyItNowPrice ? String(l.auction.buyItNowPrice) : '',
                    })
                }
                // Keep the relationship selectors in sync with persisted values so
                // edit mode shows the seller what was previously submitted.
                const savedDepartedRelationship = String(l.departedRelationship || '')
                const knownDepartedRelationship = RELATIONSHIP_OPTIONS.some(option => option.value === savedDepartedRelationship)
                setDepartedRelSelect(savedDepartedRelationship ? (knownDepartedRelationship ? savedDepartedRelationship : 'Other') : '')
                setDepartedRelOther(savedDepartedRelationship && !knownDepartedRelationship ? savedDepartedRelationship : '')

                const savedNotOwnerRelationship = String(l.notOwnerRelationship || '')
                const knownNotOwnerRelationship = NOT_OWNER_RELATIONSHIP_OPTIONS.some(option => option.value === savedNotOwnerRelationship)
                setNotOwnerRelSelect(savedNotOwnerRelationship ? (knownNotOwnerRelationship ? savedNotOwnerRelationship : 'Other') : '')
                setNotOwnerRelOther(savedNotOwnerRelationship && !knownNotOwnerRelationship ? savedNotOwnerRelationship : '')

                setSellingMethod('list')
                setCurrentStep(1)

                setDamageEditTarget({ editId, bodyType: l.bodyType || '' })
            })
            .catch(err => { if (!cancelled) console.error('Failed to load listing for edit:', err) })
            .finally(() => { if (!cancelled) setEditLoading(false) })
        return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editId, editSlug, authLoading, user?.id])

    // Retry damage independently so a failed read never erases records or form edits.
    React.useEffect(() => {
        if (!damageEditTarget || damageEditTarget.editId !== editId || authLoading || !user?.id) return
        let cancelled = false
        const loadedBodyType = damageEditTarget.bodyType
        setDamageLoading(true)
        setDamageEditLoaded(false)
        getDamageReport(damageEditTarget.editId)
            .then(report => {
                if (cancelled) return
                assertSellerDamageBinding(damageServerBinding ?? formData, report)
                const mapped = hydrateSellerDamageRecords(report.records, loadedBodyType)
                setDamageRecords(mapped)
                setDamageReadOnlyReason(mapped.find(record => record.readOnlyReason)?.readOnlyReason)
                setDamageEditLoaded(true)
            })
            .catch(err => { if (!cancelled) console.error('Failed to load existing damage records:', err) })
            .finally(() => { if (!cancelled) setDamageLoading(false) })
        return () => { cancelled = true }
    }, [damageEditTarget, damageRetryCount, editId, authLoading, user?.id, damageServerBinding])

    // Restore an ordinary browser draft after refresh/navigation, not only
    // after returning from HPI checkout. Edit mode owns its own server-backed
    // prefill and HPI-return has a dedicated restoration path below, so neither
    // should be overwritten by a stale local draft.
    React.useEffect(() => {
        if (authLoading || !user?.id || activeDraftOwnerRef.current !== user.id) return
        if (draftRestoreAttemptedRef.current) return
        if (editId || searchParams.get('hpi_success') === 'true' || searchParams.get('sellMode')) return
        // Pending sign-in handoff has priority over an unrelated historical browser draft.
        if (!isDashboard && readSellerHandoff(sessionStorage)) return
        draftRestoreAttemptedRef.current = true

        const saved = localStorage.getItem(draftKeys.draft)
        if (!saved) {
            setDamageOrigin('fresh')
            const previousKeys = sellerDraftKeys(user.id)
            if (previousKeys && localStorage.getItem(previousKeys.draft)) {
                setSubmitError('An earlier browser draft is still saved. It has not been assigned to this workspace. Open its saved listing from your dashboard, or continue with a new listing here.')
                setResumeDamageDraftId(localStorage.getItem(previousKeys.hpiDraftId))
            }
            return
        }

        try {
            const parsed = JSON.parse(saved) as Partial<FormData>
            if (!hasSellerDraftIdentity(parsed)) { setDamageOrigin('fresh'); return }

            const urlVrm = searchParams.get('vrm')
            const normaliseVrm = (value: string) => value.replace(/\s/g, '').toUpperCase()
            if (urlVrm && normaliseVrm(urlVrm) !== normaliseVrm(parsed.vrm || '')) { setDamageOrigin('fresh'); return }

            const savedDamage = restoreSellerDamageDraft(parsed)
            const boundListingId = readBoundSellerDraftId(parsed)
            const savedDraftId = localStorage.getItem(draftKeys.hpiDraftId)
            if (boundListingId && savedDraftId && boundListingId !== savedDraftId) throw new Error('The saved draft identifiers do not match. Reopen the correct vehicle from your dashboard.')
            damageBoundListingIdRef.current = boundListingId ?? null
            hasLocalDamageEvidenceRef.current = Object.prototype.hasOwnProperty.call(parsed, 'damageRecords')
            setDamageOrigin('restored')
            setDamageVersionChosen(true)
            setDamageRecords(savedDamage.records)
            setDamageRawProvenance(savedDamage.rawProvenance)
            setDamageReadOnlyReason(savedDamage.readOnlyReason)
            setDamageEditorKey(value => value + 1)
            setFormData(prev => ({
                ...prev, ...parsed,
                ...readDamageDraftProvenance(savedDamage),
                declarationAcknowledged: parsed.declarationVersion === PARTNER_DISCLOSURE.version && parsed.declarationAcknowledged === true,
                transmission: normalizeSellerTransmission(parsed.transmission),
                bodyType: normalizeSellerBodyType(parsed.bodyType, getBodyTypeKeysForVehicleType(parsed.vehicleType || 'CAR')),
                motHistory: normalizeMotHistorySnapshot(parsed.motHistory),
            }))
            setSellingMethod('list')

            const savedStep = Number(localStorage.getItem(draftKeys.step))
            const maxStep = parsed.listingType === 'AUCTION' ? 5 : 4
            const specsValid = hasCompleteSellerVehicleSpecs(
                parsed,
                getBodyTypeKeysForVehicleType(parsed.vehicleType || 'CAR'),
            )
            const savedAuction = parsed.listingType === 'AUCTION'
                ? parseSellerAuctionDraft(localStorage.getItem(draftKeys.auctionSchedule))
                : null
            setAuctionSchedule(savedAuction ?? { ...EMPTY_SELLER_AUCTION_DRAFT })
            const auctionReady = parsed.listingType !== 'AUCTION' || sellerAuctionDraftReady(savedAuction)
            const wantedStep = Number.isInteger(savedStep) && savedStep >= 1 ? Math.min(savedStep, maxStep) : 1
            setCurrentStep(!specsValid ? 1 : (!auctionReady && wantedStep > 3 ? 4 : wantedStep))
            if (!specsValid || (!auctionReady && wantedStep > 3)) setHasAttemptedNext(true)

            if (boundListingId || savedDraftId) setDraftListingId(boundListingId || savedDraftId)
        } catch (error) {
            console.error('Failed to restore saved listing draft:', error)
            setDamageOrigin('restored')
            setDamageVersionChosen(true)
            setDamageReadOnlyReason('Your saved draft could not be read. Start fresh only if you want to discard its browser copy.')
            // Keep every unreadable draft field available for recovery.
        }
    }, [editId, searchParams, isDashboard, draftKeys, user?.id, authLoading])

    // Checkout returns omit editId. An edit therefore has its own tab-local
    // snapshot; it must never become an ordinary new-listing browser draft.
    React.useEffect(() => {
        if (authLoading || !user?.id || activeDraftOwnerRef.current !== user.id
            || activeDraftWorkspaceRef.current !== damageWorkspace) return
        if (searchParams.get('hpi_success') !== 'true') return
        const journey = captureDamageJourney()
        const sessionId = searchParams.get('session_id')
        const urlVrm = searchParams.get('vrm')
        const editSnapshotRaw = sessionStorage.getItem(`${draftKeys.hpiCheckout}:edit`)
        let editSnapshot: { ownerId: string; workspace: string; editId: string; editSlug?: string | null;
            form: Partial<FormData>; auctionSchedule?: unknown } | null = null
        let parsed: Partial<FormData> | null = null
        let savedDraftId: string | null = null
        try {
            if (editSnapshotRaw) {
                editSnapshot = JSON.parse(editSnapshotRaw)
                if (!editSnapshot || editSnapshot.ownerId !== user.id || editSnapshot.workspace !== damageWorkspace
                    || typeof editSnapshot.editId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(editSnapshot.editId)
                    || !editSnapshot.form || typeof editSnapshot.form !== 'object') throw new Error('Invalid edit checkout snapshot.')
                parsed = editSnapshot.form
                savedDraftId = editSnapshot.editId
            } else {
                const saved = localStorage.getItem(draftKeys.draft)
                parsed = saved ? JSON.parse(saved) as Partial<FormData> : null
                savedDraftId = localStorage.getItem(draftKeys.hpiDraftId)
            }
        } catch {
            setHpiVerifyError('Your saved checkout details could not be read. They have been kept; reopen the original listing or contact support.')
            setSellingMethod('list')
            return
        }
        const binding = parseHpiBinding(sessionStorage.getItem(draftKeys.hpiCheckout))
        if (!parsed?.vrm || !savedDraftId || !matchesHpiReturn(binding, parsed.vrm, urlVrm, savedDraftId)) {
            setHpiVerifyError('This checkout does not match your saved vehicle. Your payment has not been reapplied. Please contact support with the checkout reference.')
            setSellingMethod('list')
            setCurrentStep(1)
            return
        }
        if (!sessionId) {
            setHpiVerifyError("Couldn't verify your payment — no session reference found.")
            setSellingMethod('list')
            return
        }
        const verifiedDraft = parsed
        const verifiedListingId = savedDraftId
        const verifiedEditSnapshot = editSnapshot
        let cancelled = false
        setIsVerifyingHpiPayment(true)
        setDamageLoading(true)
        setHpiVerifyError(null)
        setSellingMethod('list')
        journey.run(() => Promise.all([
            getSessionStatus(sessionId, journey.requestScope),
            apiClient<{ data: Listing }>(`/listings/${verifiedListingId}`, { cache: 'no-store' }, journey.requestScope),
            getDamageReport(verifiedListingId, journey.requestScope),
        ])).then(async ([status, listing, report]) => {
            if (cancelled || !journey.current()) return
            if (status.paymentStatus !== 'paid'
                || status.metadata?.listingId !== verifiedListingId
                || normalizeVehicleRegistration(status.metadata?.vrm) !== binding?.vrm) {
                throw new Error('This vehicle history check payment could not be verified for your saved vehicle. If you were charged, please contact support.')
            }
            assertSellerDraftVehicleIdentity(verifiedDraft, listing.data, verifiedListingId)
            assertSellerDamageBinding(listing.data, listing.data)
            const canonical = readDamageDraftProvenance(listing.data)
            assertSellerDamageBinding(canonical, report)
            const savedDamage = restoreSellerDamageDraft(verifiedDraft)
            const hasSnapshotEvidence = Object.prototype.hasOwnProperty.call(verifiedDraft, 'damageRecords')
            if (hasSnapshotEvidence) assertSellerDamageBinding(savedDamage, canonical, savedDamage.records)
            const records = hasSnapshotEvidence ? savedDamage.records
                : hydrateSellerDamageRecords(report.records, listing.data.bodyType || '')
            hasLocalDamageEvidenceRef.current = hasSnapshotEvidence
            damageBoundListingIdRef.current = verifiedListingId
            setDamageOrigin('server')
            setDamageVersionChosen(true)
            setDamageServerBinding(canonical)
            setDamageRecords(records)
            setDamageRawProvenance(hasSnapshotEvidence ? savedDamage.rawProvenance : {})
            setDamageReadOnlyReason(savedDamage.readOnlyReason || records.find(record => record.readOnlyReason)?.readOnlyReason)
            setDamageEditLoaded(true)
            setDamageEditTarget(null)
            setDamageEditorKey(value => value + 1)
            if (verifiedEditSnapshot) {
                setHpiReturnEditId(verifiedListingId)
                setHpiReturnEditSlug(verifiedEditSnapshot.editSlug || null)
                setDraftListingId(null)
            } else {
                setDraftListingId(verifiedListingId)
            }
            setExistingAuctionStatus(listing.data.auction?.status ?? null)
            setFormData({
                ...INITIAL_FORM, ...verifiedDraft, ...canonical,
                declarationAcknowledged: verifiedDraft.declarationVersion === PARTNER_DISCLOSURE.version && verifiedDraft.declarationAcknowledged === true,
                transmission: normalizeSellerTransmission(verifiedDraft.transmission),
                bodyType: normalizeSellerBodyType(verifiedDraft.bodyType, getBodyTypeKeysForVehicleType(verifiedDraft.vehicleType || 'CAR')),
                motHistory: normalizeMotHistorySnapshot(verifiedDraft.motHistory),
            })
            const returnedAuction = verifiedDraft.listingType === 'AUCTION'
                ? parseSellerAuctionDraft(verifiedEditSnapshot
                    ? JSON.stringify(verifiedEditSnapshot.auctionSchedule ?? null)
                    : localStorage.getItem(draftKeys.auctionSchedule)) : null
            setAuctionSchedule(returnedAuction ?? { ...EMPTY_SELLER_AUCTION_DRAFT })
            const specsValid = hasCompleteSellerVehicleSpecs(verifiedDraft, getBodyTypeKeysForVehicleType(verifiedDraft.vehicleType || 'CAR'))
            setCurrentStep(specsValid ? 2 : 1)
            if (!specsValid) setHasAttemptedNext(true)
            const result = await journey.run(() => applyHpiFee(sessionId, journey.requestScope))
            if (cancelled || !journey.current()) return
            if (!result.applied) throw new Error('Your payment was received, but the vehicle history report request has not been confirmed. Please contact support. Do not pay again.')
            setIsHpiUnlocked(true)
            // Retain the owner/workspace-bound snapshot until submission. A
            // refresh of this return URL must still recover unsaved edit evidence.
        }).catch(error => {
            if (!cancelled && journey.current()) setHpiVerifyError(error instanceof Error ? error.message : "Couldn't verify your payment. Please refresh or contact support if you were charged.")
        }).finally(() => {
            if (!cancelled && journey.current()) { setIsVerifyingHpiPayment(false); setDamageLoading(false) }
        })
        return () => { cancelled = true }
        // Checkout restoration runs once for this URL/owner/workspace, not on form edits.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [searchParams, draftKeys, user?.id, authLoading, damageWorkspace])

    // A browser copy of an HPI or interrupted-submit draft cannot choose the
    // server model. Check the authoritative listing AND empty-report binding.
    React.useEffect(() => {
        if (!draftListingId || editId || authLoading || !user?.id) return
        let cancelled = false
        setDamageLoading(true)
        setDamageEditLoaded(false)
        Promise.all([
            apiClient<{ data: Listing }>(`/listings/${draftListingId}`, { cache: 'no-store' }),
            getDamageReport(draftListingId),
        ]).then(([listing, report]) => {
            if (cancelled) return
            assertSellerDraftVehicleIdentity({ ...formData,
                ...(damageBoundListingIdRef.current ? { damageBoundListingId: damageBoundListingIdRef.current } : {}),
            }, listing.data, draftListingId)
            assertSellerDamageBinding(listing.data, listing.data)
            const canonical = readDamageDraftProvenance(listing.data)
            assertSellerDamageBinding(canonical, report)
            if (hasLocalDamageEvidenceRef.current) {
                assertSellerDamageBinding(damageState, canonical, damageRecords)
            } else {
                const records = hydrateSellerDamageRecords(report.records, listing.data.bodyType || '')
                setDamageRecords(records)
                setDamageReadOnlyReason(records.find(record => record.readOnlyReason)?.readOnlyReason)
                setDamageRawProvenance({})
            }
            setFormData(previous => ({ ...previous, ...canonical }))
            setDamageServerBinding(canonical)
            setDamageOrigin('server')
            setDamageVersionChosen(true)
            setDamageEditLoaded(true)
            damageBoundListingIdRef.current = draftListingId
        }).catch(error => {
            if (cancelled) return
            setDamageReadOnlyReason(error instanceof Error ? error.message : 'The saved condition report is unavailable. Reopen this draft before continuing.')
        }).finally(() => { if (!cancelled) setDamageLoading(false) })
        return () => { cancelled = true }
        // Do not refetch and overwrite a seller's unsubmitted edits on each keystroke.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [draftListingId, editId, user?.id, authLoading, damageRetryCount])

    // Persist the form and the seller's current step so a normal browser
    // refresh resumes where they were instead of dropping back to method choice.
    React.useEffect(() => {
        // An existing advert is server-backed. Never copy its edit form into
        // the new-listing draft, where it could be published as a duplicate.
        if (editId) return
        if (!authLoading && user?.id && readyDraftOwner === user.id && activeDraftOwnerRef.current === user.id
            && readyDraftWorkspace === damageWorkspace && activeDraftWorkspaceRef.current === damageWorkspace
            && !damageSubmissionCompleteRef.current
            && damageOrigin !== 'pending' && damageVersionChosen && !damageReadOnlyReason
            && sellingMethod === 'list' && hasSellerDraftIdentity(formData)) {
            localStorage.setItem(draftKeys.draft, JSON.stringify(buildSellerDamageDraft({ ...formData,
                ...(damageBoundListingIdRef.current ? { damageBoundListingId: damageBoundListingIdRef.current } : {}),
            }, damageState)))
            localStorage.setItem(draftKeys.step, String(currentStep))
            if (formData.listingType === 'AUCTION') {
                localStorage.setItem(draftKeys.auctionSchedule, JSON.stringify(auctionSchedule))
            } else {
                localStorage.removeItem(draftKeys.auctionSchedule)
            }
        }
    }, [editId, formData, damageRecords, damageRawProvenance, damageReadOnlyReason, damageOrigin, damageVersionChosen, auctionSchedule, sellingMethod, currentStep, draftKeys, user?.id, authLoading, readyDraftOwner, readyDraftWorkspace, damageWorkspace, draftListingId])

    const handleStartFresh = () => {
        const confirmed = window.confirm(
            'Start a fresh listing? This will clear all unsaved vehicle details, photos, pricing and auction settings from this form.'
        )
        if (!confirmed) return

        // Clear every browser-side draft reference first so the reset cannot be
        // restored on the next render or after a refresh.
        localStorage.removeItem(draftKeys.draft)
            localStorage.removeItem(draftKeys.auctionSchedule)
        localStorage.removeItem(draftKeys.step)
        localStorage.removeItem(draftKeys.hpiDraftId)
        draftRestoreAttemptedRef.current = true

        resetDamageJourney()
        setDamageOrigin('fresh')
        // Reset the listing itself and all wizard-only state. Existing server
        // drafts are deliberately not deleted here; this action clears the
        // current unsaved form without silently destroying a saved listing.
        setFormData({ ...INITIAL_FORM, features: [], images: [], videoUrls: [], motHistory: [] })
        setAuctionSchedule({ ...EMPTY_SELLER_AUCTION_DRAFT })
        setCurrentStep(1)
        setSellingMethod(null)
        setManualMakeEntry(false)
        setManualModelEntry(false)
        setManualVariantEntry(false)
        setShowHpiModal(false)
        setIsHpiUnlocked(false)
        setExistingAuctionStatus(null)
        setIsVerifyingHpiPayment(false)
        setHpiVerifyError(null)
        setIsProcessingPayment(false)
        setDraftListingId(null)
        setDamageImageCount(0)
        setDamageRecords([])
        setHasAttemptedNext(false)
        setAuctionSchedule({
            startTime: '',
            reservePrice: '',
            startingBid: '',
            minIncrement: '100',
            buyItNowPrice: '',
        })
        setVideoUrlInput('')
        setVideoUrlError('')
        setDepartedRelSelect('')
        setDepartedRelOther('')
        setNotOwnerRelSelect('')
        setNotOwnerRelOther('')
        setDvlaLoading(false)
        setDvlaError(null)
        setDvlaSuccess(false); setMotFeedback(null)
        setBaseValuation(null)
        valuationBaseKeyRef.current = null
        setValuation(null)
        setValuationLoading(false)
        setValuationError(null)
        valuationJourneyIdRef.current = null
        valuationJourneyBaseKeyRef.current = null
        setSubmitError(null)

        // Strip HPI/edit/query parameters so a stale URL cannot repopulate the
        // newly-cleared form.
        router.replace(window.location.pathname, { scroll: false })
    }


    const isAuthenticated = !!user
    const isEmailVerified = !!user?.email_confirmed_at
    const isDealerStaff = !!((profile as any)?.dealerStaffMemberships?.length)
    const isVerifiedDealer = profile?.role === 'DEALER' && (!!profile?.dealerProfile?.isVerified || isDealerStaff)

    // Header quick navigation can take a seller straight into the requested
    // listing channel. Keep edit/HPI flows authoritative and apply the shortcut
    // only once per requested mode.
    React.useEffect(() => {
        if (isDashboard || editId || searchParams.get('hpi_success') === 'true') return

        const sellMode = searchParams.get('sellMode')
        const pricingIntent = parseSellPricingIntent(sellMode, searchParams.get('package'))
        if (!pricingIntent) return
        if (quickSellModeAppliedRef.current === pricingIntent.key) return

        if (!isAuthenticated) {
            setShowLoginModal(true)
            return
        }
        if (!isEmailVerified) {
            router.push('/auth/onboarding')
            return
        }
        if (profile?.role === 'DEALER' && !isVerifiedDealer) {
            router.push('/dashboard/dealer')
            return
        }

        const listingType: FormData['listingType'] = pricingIntent.listingType
        quickSellModeAppliedRef.current = pricingIntent.key
        draftRestoreAttemptedRef.current = true
        if (damageOrigin === 'pending') setDamageOrigin('fresh')
        setFormData(prev => ({
            ...prev,
            listingType,
            badgeTier: pricingIntent.badgeTier,
            status: 'ACTIVE',
        }))
        setSellingMethod('list')
        setCurrentStep(1)
        setHasAttemptedNext(false)

        trackEvent(SELLER_FUNNEL.LISTING_STARTED, {
            listing_type: sellMode,
            seller_role: profile?.role || 'UNKNOWN',
            entry_point: 'header_quick_navigation',
            valuation_id: valuationJourneyIdRef.current || undefined,
        })
    }, [
        editId,
        isAuthenticated,
        isDashboard,
        isEmailVerified,
        isVerifiedDealer,
        profile?.role,
        router,
        searchParams,
        trackEvent,
    ])

    const set = <K extends keyof FormData>(key: K, val: FormData[K]) =>
        setFormData(prev => ({ ...prev, [key]: val, ...(key === "declarationAcknowledged" ? { declarationVersion: val === true ? PARTNER_DISCLOSURE.version : undefined } : {}) }))

    const expectedShape = formData.damageSchemaVersion === 2 && damageCapabilities
        ? resolveDamageDraftProvenance({ kind: 'fresh', capabilities: { ...damageCapabilities, activeSchemaVersion: 2 },
            vehicleType: formData.vehicleType, bodyType: formData.bodyType }).damageModelId
        : formData.damageModelId
    const damageClassificationIssue = formData.damageSchemaVersion === 2 && expectedShape !== formData.damageModelId
        ? 'The vehicle shape no longer matches its saved damage map. Restore the original shape or start a fresh listing with newly entered damage.' : null

    const canChangeDamageClassification = (vehicleType: VehicleTypeValue, bodyType: string) => {
        if ((editId || draftListingId) && !damageEditLoaded) { alert('Wait for this saved vehicle and its condition report to load before changing details.'); return false }
        if (damageEntryPending) { alert('Save or cancel the current damage entry before changing the vehicle shape.'); return false }
        if (formData.damageSchemaVersion !== 2 || (!damageServerBinding && !damageRecords.length)) return true
        const target = damageCapabilities ? resolveDamageDraftProvenance({ kind: 'fresh',
            capabilities: { ...damageCapabilities, activeSchemaVersion: 2 }, vehicleType, bodyType }).damageModelId : undefined
        if (target === formData.damageModelId) return true
        alert('This damage map belongs to the original vehicle shape. Keep that shape, or start a fresh listing and enter its damage separately.')
        return false
    }

    const checkedDamagePayload = (target = damageServerBinding ?? formData) => {
        if (!damageVersionChosen || damageOrigin === 'pending') throw new Error(damageCapabilitiesError || 'Please wait for the condition form to finish loading.')
        if ((editId || draftListingId) && !damageEditLoaded) throw new Error('Wait for the existing damage information to load before continuing.')
        if (damageEntryPending) throw new Error('Save or cancel the current damage entry before continuing.')
        if (damageReadOnlyReason) throw new Error(damageReadOnlyReason)
        if (damageClassificationIssue) throw new Error(damageClassificationIssue)
        return prepareSellerDamageSave({ records: damageRecords, sourceBinding: damageState, targetBinding: target })
    }

    const acceptCreatedDamageDraft = (data: { id: string; reusedExistingDraft?: boolean; damageSchemaVersion?: number | null; damageModelId?: string | null }) => {
        // An idempotent response is an existing draft, including one with the
        // same schema/model. Never replace its report using a fresh form.
        if (data.reusedExistingDraft !== false) {
            setResumeDamageDraftId(data.id)
            throw new Error('An existing draft was found for this vehicle. Your current form has been kept. Open the saved draft to review its condition report before continuing.')
        }
        assertSellerDamageBinding(data, data)
        const canonical = readDamageDraftProvenance(data)
        setDraftListingId(data.id)
        damageBoundListingIdRef.current = data.id
        localStorage.setItem(draftKeys.hpiDraftId, data.id)
        hasLocalDamageEvidenceRef.current = true
        if (damageRecords.length) assertSellerDamageBinding(damageState, canonical, damageRecords)
        else assertSellerDamageBinding(canonical, canonical)
        setDamageServerBinding(canonical)
        setFormData(previous => ({ ...previous, ...canonical }))
        setDamageRawProvenance({})
        setDamageOrigin('server')
        setDamageVersionChosen(true)
        setDamageEditLoaded(true)
        localStorage.setItem(draftKeys.draft, JSON.stringify(buildSellerDamageDraft({ ...formData, ...canonical, damageBoundListingId: data.id }, {
            ...damageState, ...canonical, rawProvenance: {},
        })))
        return canonical
    }

    const clearCompletedSellerDraft = () => {
        damageSubmissionCompleteRef.current = true
        damageBoundListingIdRef.current = null
        localStorage.removeItem(draftKeys.draft)
        localStorage.removeItem(draftKeys.auctionSchedule)
        localStorage.removeItem(draftKeys.step)
        localStorage.removeItem(draftKeys.hpiDraftId)
        sessionStorage.removeItem(draftKeys.hpiCheckout)
        sessionStorage.removeItem(`${draftKeys.hpiCheckout}:edit`)
    }

    const isAuction = formData.listingType === 'AUCTION'
    const isCaravan = formData.bodyType === 'CARAVAN'
    const isLeisure = isCaravan || ['CAMPERVAN', 'MOTORHOME'].includes(formData.bodyType)
    // A touring caravan is a VIN/CRiS-identified trailer, not a DVLA-registered motor vehicle.
    const chooseBodyType = (key: BodyTypeValue) => {
        if (formData.bodyType === key) return
        if (!canChangeDamageClassification(['CARAVAN', 'CAMPERVAN', 'MOTORHOME'].includes(key) ? 'CAR' : formData.vehicleType, key)) return
        if (key === 'CARAVAN' && damageRecords.length > 0) {
            alert('This listing has saved vehicle damage declarations. Keep the original vehicle type or review and remove those declarations before changing it to a caravan.')
            return
        }
        lookupRequestRef.current += 1
        setDvlaLoading(false)
        if (key === 'CARAVAN') {
            setFormData(prev => ({
                ...prev,
                vehicleType: 'CAR',
                ...registrationLookupReset(prev.vrm, ''),
                bodyType: key,
                badgeTier: prev.listingType === 'AUCTION' ? 'FREE' : 'BASIC',
                vrm: '', vin: '', make: '', model: '', year: '', variant: '',
                priceAsking: '', priceMin: '', mileage: '', fuelType: '', transmission: '',
                engineSize: '', bhp: '', motStatus: '', taxStatus: '',
                motExpiryDate: '', taxDueDate: '', motHistory: [],
                officialVehicleData: undefined, euroStandard: '',
                co2Emissions: '', ulezCompliant: null,
            }))
            setDvlaSuccess(false)
            setMotFeedback(null)
            setDvlaError(null)
            setBaseValuation(null)
            setValuation(null)
            setDamageRecords([])
        } else {
            set('bodyType', key)
        }
    }
    const bodyTypeKeys = getBodyTypeKeysForVehicleType(formData.vehicleType)
    const automaticExteriorGrade = computeExteriorGradeFromDefectCount(damageRecords.length)

    // The backend returns one unchanged retail+auction quote per vehicle for
    // 24 hours. Seller inputs remain listing details, not a new quote.
    const valuationReady =
        !isLeisure &&
        formData.vehicleType === 'CAR' &&
        !!formData.make &&
        !!formData.model &&
        Number(formData.year) >= 1950 &&
        formData.mileage !== '' &&
        Number(formData.mileage) >= 0

    const currentValuationBaseKey = getValuationBaseKey(formData, editId)

    React.useEffect(() => {
        if (!valuationReady) {
            setBaseValuation(null)
            valuationBaseKeyRef.current = null
            setValuation(null)
            setValuationError(null)
            setValuationLoading(false)
            return
        }

        // A valuation supplied by the landing-page registration/mileage lookup
        // is already the correct base. Do not ask the market again.
        if (baseValuation && valuationBaseKeyRef.current === currentValuationBaseKey) {
            return
        }

        setBaseValuation(null)
        setValuation(null)
        valuationBaseKeyRef.current = null

        let cancelled = false
        const timer = window.setTimeout(() => {
            setValuationLoading(true)
            setValuationError(null)

            const normalizedVrm = formData.vrm.replace(/\s/g, "").toUpperCase()
            const startsNewJourney =
                !valuationJourneyIdRef.current
                || valuationJourneyBaseKeyRef.current !== currentValuationBaseKey

            if (startsNewJourney) {
                valuationJourneyIdRef.current = crypto.randomUUID()
                valuationJourneyBaseKeyRef.current = currentValuationBaseKey
            }

            const valuationId = valuationJourneyIdRef.current!

            getVehicleValuation({
                make: formData.make,
                model: formData.model,
                year: Number(formData.year),
                mileage: Number(formData.mileage),
                excludeListingId: editId || undefined,
                valuationId,
                registration: normalizedVrm || undefined,
            })
                .then((result) => {
                    if (cancelled) return
                    valuationBaseKeyRef.current = currentValuationBaseKey
                    setBaseValuation(result)

                    if (startsNewJourney) {
                        trackEvent(SELLER_FUNNEL.VALUATION_REQUESTED, {
                            valuation_id: valuationId,
                            entry_point: isDashboard ? "dashboard_listing_wizard" : "listing_wizard",
                            listing_type: listingTypeLabel(formData.listingType),
                            registration: normalizedVrm || undefined,
                            mileage: Number(formData.mileage) || undefined,
                            make: formData.make || undefined,
                            model: formData.model || undefined,
                            year: Number(formData.year) || undefined,
                            valuation_source: result.source,
                            valuation_comparables: result.comparables,
                            valuation_confidence: result.confidence,
                            valuation_confidence_score: result.confidenceScore,
                            valuation_low: result.low,
                            valuation_mid: result.mid,
                            valuation_high: result.high,
                            market_value: result.auction.marketValue,
                            auction_opening_bid: result.auction.openingBid,
                            auction_reserve_low: result.auction.reserveLow,
                            auction_reserve_high: result.auction.reserveHigh,
                            auction_suggested_reserve: result.auction.suggestedReserve,
                            retail_suggested_asking: result.retail.suggestedAsking,
                            retail_suggested_minimum: result.retail.suggestedMinimum,
                            live_market_status: result.marketEvidence?.liveUkSearchStatus,
                        })
                    }
                })
                .catch((error: any) => {
                    if (cancelled) return
                    console.error('Base vehicle valuation failed:', error)
                    setBaseValuation(null)
                    setValuation(null)
                    setValuationError(error?.message || 'Valuation unavailable')
                })
                .finally(() => {
                    if (!cancelled) setValuationLoading(false)
                })
        }, 550)

        return () => {
            cancelled = true
            window.clearTimeout(timer)
        }
    }, [
        valuationReady,
        currentValuationBaseKey,
        formData.vrm,
        formData.make,
        formData.model,
        formData.year,
        formData.mileage,
        formData.listingType,
        editId,
        isDashboard,
        trackEvent,
        baseValuation,
    ])

    // The backend now freezes the complete customer quote for 24 hours.
    // Recalculating it from seller answers would silently break that promise.
    // Seller-entered asking prices and reserves remain fully editable.
    React.useEffect(() => {
        setValuation(baseValuation)
    }, [baseValuation])

    function applyValuation() {
        if (!valuation) return

        // The dealer auction field controls the bidding reference and opening
        // bid. Retail is a public asking price. Apply the corresponding price
        // from the same frozen market base; never reuse auction as retail.
        if (isAuction) {
            set("priceAsking", String(valuation.auction.marketValue))
            setAuctionSchedule(prev => ({
                ...prev,
                reservePrice: String(valuation.auction.suggestedReserve),
            }))
            return
        }

        set("priceAsking", String(valuation.retail.suggestedAsking))
        // A retail offer floor is optional; sellers choose it themselves.
        set("priceMin", "")
    }

    const auctionMarketValue = isAuction ? (parseFloat(formData.priceAsking) || 0) : 0
    const platformOpeningBid = getAuctionOpeningBid(auctionMarketValue)
    const reserveGuide = getAuctionReserveGuide(auctionMarketValue)

    React.useEffect(() => {
        if (!isAuction || platformOpeningBid <= 0) return
        const nextStartingBid = String(platformOpeningBid)
        setAuctionSchedule(prev =>
            prev.startingBid === nextStartingBid
                ? prev
                : { ...prev, startingBid: nextStartingBid }
        )
    }, [isAuction, platformOpeningBid])

    const missingSellerDeclarations = getMissingSellerDeclarations(formData)
    const declarationError = hasAttemptedNext
        ? sellerDeclarationErrorMessage(missingSellerDeclarations)
        : null
    const confirmCheckboxMissing = hasAttemptedNext && !formData.declarationAcknowledged

    const totalSteps = isAuction ? 5 : 4
    // The listing method was already selected on the previous screen.
    // Progress now counts only the real editable pages.
    const WIZARD_STEPS = isAuction
        ? [
            { id: 1, icon: Car, title: "Details" },
            { id: 2, icon: Camera, title: "Media" },
            { id: 3, icon: DollarSign, title: "Pricing" },
            { id: 4, icon: Gavel, title: "Auction" },
            { id: 5, icon: CheckCircle, title: "Review" },
        ]
        : [
            { id: 1, icon: Car, title: "Details" },
            { id: 2, icon: Camera, title: "Media" },
            { id: 3, icon: DollarSign, title: "Pricing" },
            { id: 4, icon: CheckCircle, title: "Review" },
        ]

    // Human-readable guidance belongs to the *current step*. It supplements,
    // rather than changes, the existing DVLA/MOT lookup, validation and rules.
    const stepGuide = currentStep === 1
        ? {
            what: isCaravan
                ? "Add a title and location, then any caravan details you know. Registration, VIN/CRiS, mileage and year are not required. Complete the seller declarations truthfully."
                : "Enter your registration and check the vehicle details. Answer the condition, ownership and legal questions truthfully.",
            why: isCaravan
                ? "Caravan listings are completed manually. Your photographs, optional details and seller declarations help buyers assess the caravan."
                : "Registration can fill available DVLA/MOT details for you. Accurate information helps buyers understand the vehicle and avoids delays at review.",
            reminder: "Items marked * are required. Extra vehicle information is optional unless marked.",
        }
        : currentStep === 2
            ? {
                what: isCaravan
                    ? "Add at least one clear photograph. Include the exterior, interior, equipment and any damage you know about."
                    : isLeisure
                        ? "Add at least 10 clear photos showing the campervan exterior, interior and any faults."
                        : "Add at least 10 clear photos showing the exterior, interior and any faults. Finish or cancel any open damage-map entry.",
                why: isLeisure
                    ? "Buyers need your own photographs to assess the vehicle and its condition before making an offer or bidding."
                    : "Buyers need to see the car and its condition before making an offer or bidding. Vehicle history checks remain optional.",
                reminder: "Upload photos, then choose Next Step. You can add more photos later.",
            }
            : currentStep === 3
                ? {
                    what: isLeisure
                        ? (isAuction ? "Enter your own auction estimate. CarMazium does not provide caravan or campervan valuations." : "Enter your own public asking price. CarMazium does not provide caravan or campervan valuations.")
                        : isAuction
                        ? "Review CarMazium's Auction valuation, then confirm the estimated value for your vehicle."
                        : "Review the suggested Retail value and choose your own public asking price. A lower acceptable offer price is optional.",
                    why: isAuction
                        ? "The value helps calculate the opening bid; it is not shown as an advertised asking price to bidders."
                        : "Buyers see the asking price. Any lower acceptable offer floor is not shown publicly.",
                    reminder: isLeisure ? "You choose your asking price or auction estimate and reserve." : "These are guides only. You stay in control of your vehicle's asking price or Auction reserve.",
                }
                : currentStep === 4 && isAuction
                    ? {
                        what: "Choose whether your Auction starts now or later. Enter your reserve and the minimum bid increment.",
                        why: "The reserve is the minimum you would accept and stays hidden from bidders. CarMazium calculates the opening bid automatically.",
                        reminder: "Buy It Now is optional. Check the dates and prices before continuing.",
                    }
                    : {
                        what: "Check the details, photos, price and declarations. Use Edit beside a section to make any corrections.",
                        why: "A final review helps prevent mistakes before submitting your vehicle for moderation and any applicable Retail checkout.",
                        reminder: "Nothing in this guidance changes CarMazium's listing fees, Auction rules or admin approval.",
                    }

    const fieldReasons: Record<string, string> = {
        registration: "The registration is used to find available DVLA and MOT vehicle details.",
        make: "The make identifies the manufacturer and helps buyers find your car.",
        model: "The model helps buyers search for and compare the correct vehicle.",
        year: "The vehicle's year helps buyers judge its age and market value.",
        condition: "A condition declaration helps buyers understand wear and any faults.",
        serviceHistory: "Choose the service history supported by the vehicle records. Select None if there is no service history.",
        mechanicalIssues: "Declare known mechanical faults, or explicitly select No known faults.",
        electricalIssues: "Declare known electrical faults, or explicitly select No known faults.",
        numberOfKeys: "Confirm how many keys will be handed over with the vehicle. Select 0 if there are no keys.",
        body: "Body type helps buyers filter for the vehicle shape they want.",
        location: "The area helps buyers decide whether collection or delivery is practical.",
        mileage: "Mileage is important to valuation and buyer confidence.",
        fuel: "Fuel type is a core buying and search filter.",
        transmission: "Transmission allows buyers to find manual or automatic vehicles.",
        title: "A clear title identifies the vehicle in search results.",
        description: "Describe the car honestly, including relevant faults, history and features.",
        owners: "The keeper history provides useful background to buyers.",
        writeoff: "Buyers must be told about an insurance write-off declaration.",
        stolen: "An accurate stolen/recovered answer helps buyers understand vehicle history.",
        finance: "Outstanding finance may affect completion of the sale.",
        keeper: "We need to understand your authority to sell the vehicle.",
        relationship: "If you are not the keeper, explain your relationship to the keeper.",
        estate: "For an estate sale, explain your relationship to the owner.",
        confirmation: "You must confirm your declarations are accurate before listing.",
        photos: "At least 10 clear photos are needed to show buyers the vehicle.",
        asking: "Your chosen price supplies the reference for this listing.",
        minimum: "The optional lower price cannot be more than the asking price.",
        start: "A future start needs a valid date and time.",
        reserve: "The hidden reserve is the minimum amount you would accept.",
        auctionvalue: "The Auction valuation sets the automatic opening-bid guide.",
        increment: "Each new bid must rise by at least the minimum increment.",
        "buy-now": "This optional price lets buyers request an immediate purchase.",
    }
    // Auto-generate title from make + model + year
    React.useEffect(() => {
        if (formData.make && formData.model && formData.year) {
            const auto = `${formData.make} ${formData.model} ${formData.year}`
            if (!formData.title || formData.title.includes(formData.make)) {
                set("title", auto)
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [formData.make, formData.model, formData.year])

    // Move to the start of the *new form step*, never the top of the site.
    // Invalid Next clicks do not change currentStep and therefore never trigger
    // this effect or disrupt the seller's scroll position.
    React.useEffect(() => {
        if (!sellingMethod) return
        const frame = window.requestAnimationFrame(() => {
            document.getElementById('listing-wizard-step-header')?.scrollIntoView({
                behavior: 'auto',
                block: 'start',
            })
        })
        return () => window.cancelAnimationFrame(frame)
    }, [currentStep, sellingMethod])

    // If the listing type switches from AUCTION to CLASSIFIED (e.g. user changes
    // tier in the pricing step), clear any Cat A/B selection — those are
    // auction-only categories and must not carry over to a retail listing.
    React.useEffect(() => {
        if (formData.listingType === 'CLASSIFIED' &&
            (formData.writeOffCategory === 'CAT_A' || formData.writeOffCategory === 'CAT_B')) {
            set('writeOffCategory', '')
        }
    }, [formData.listingType])

    // ─── Departed sale handlers ──────────────────────────────────────────────────

    const handleRelSelectChange = (v: string) => {
        setDepartedRelSelect(v)
        if (v !== 'Other') {
            set('departedRelationship', v)
            setDepartedRelOther('')
        } else {
            set('departedRelationship', '') // 'Other' sentinel — wait for freetext
        }
    }

    const handleRelOtherChange = (v: string) => {
        setDepartedRelOther(v)
        set('departedRelationship', v)
    }

    // ─── Not legal registered keeper handlers ───────────────────────────────────

    const handleNotOwnerRelSelectChange = (v: string) => {
        setNotOwnerRelSelect(v)
        if (v !== 'Other') {
            set('notOwnerRelationship', v)
            setNotOwnerRelOther('')
        } else {
            set('notOwnerRelationship', '') // 'Other' sentinel — wait for freetext
        }
    }

    const handleNotOwnerRelOtherChange = (v: string) => {
        setNotOwnerRelOther(v)
        set('notOwnerRelationship', v)
    }

    // ─── Navigation ─────────────────────────────────────────────────────────────

    const getStepValidationError = (step = currentStep): string | null => {
        switch (step) {
            case 1: {
                if (!damageVersionChosen || damageOrigin === 'pending') return damageCapabilitiesError || 'Preparing the vehicle condition form. Please wait a moment.'
                const inputIssue = listingDetailsInputIssue(formData)
                if (inputIssue) return inputIssue.message
                if (isCaravan) {
                    if (formData.vin.trim() && !/^[A-HJ-NPR-Z0-9]{17}$/i.test(formData.vin.trim())) return 'If you enter a caravan VIN, it must contain 17 valid characters. You can leave it blank.'
                    const missing: string[] = []
                    if (!formData.title || formData.title.trim().length < 5) missing.push('listing title')
                    if (!formData.location.trim()) missing.push('location')
                    missing.push(...missingSellerDeclarations)
                    return missing.length ? `Please complete: ${missing.join(', ')}.` : null
                }
                const missing: string[] = []
                if (!isCaravan && !formData.vrm.trim()) missing.push('registration')
                if (!formData.make.trim()) missing.push('make')
                if (!formData.model.trim()) missing.push('model')
                if (!formData.year) missing.push('year')
                if (!isCaravan && !formData.mileage) missing.push('mileage')
                if (!isCaravan && !formData.fuelType) missing.push('fuel type')
                if (!isCaravan && !normalizeSellerTransmission(formData.transmission)) missing.push('transmission')
                if (formData.vehicleType !== 'MOTORCYCLE' && !normalizeSellerBodyType(formData.bodyType, bodyTypeKeys)) missing.push('body type')
                if (!formData.title || formData.title.length < 5) missing.push('listing title')
                if (!formData.location.trim()) missing.push('location')
                if (!formData.owners) missing.push('previous keepers')
                if (!formData.description.trim()) missing.push('description')
                if (!formData.condition) missing.push('condition')
                if (!formData.serviceHistory.trim()) missing.push('service history')
                if (!formData.numberOfKeys.trim()) missing.push('number of keys')
                if (faultDeclarationError(formData.mechanicalIssues, 'mechanical')) missing.push('mechanical fault declaration')
                if (faultDeclarationError(formData.electricalIssues, 'electrical')) missing.push('electrical fault declaration')
                missing.push(...missingSellerDeclarations)
                if ((formData.writeOffCategory === 'CAT_A' || formData.writeOffCategory === 'CAT_B') && formData.listingType !== 'AUCTION') {
                    return 'Category A and Category B vehicles can only be listed in Auction. Switch this listing to Auction to continue.'
                }
                if (missing.length === 1 && missing[0] === "confirmation checkbox") {
                    return "Please tick the confirmation box to continue."
                }
                return missing.length > 0
                    ? `Please complete: ${missing.join(', ')}.`
                    : null
            }
            case 2: {
                if (!damageVersionChosen || damageOrigin === 'pending') return damageCapabilitiesError || 'Preparing the vehicle condition form. Please wait a moment.'
                if (damageReadOnlyReason) return damageReadOnlyReason
                if (damageClassificationIssue) return damageClassificationIssue
                if ((editId || draftListingId) && !damageEditLoaded) return 'Existing damage information has not loaded. Wait or select Retry loading damage on this step; your saved records have not been changed.'
                if (damageEntryPending) {
                    return 'Please save or cancel the open damage entry before leaving Photos. Wait for any photo upload to finish.'
                }
                const minPhotos = isCaravan ? 1 : 10
                const missingPhotos = Math.max(0, minPhotos - formData.images.length)
                return missingPhotos > 0
                    ? `Please add ${missingPhotos} more photo${missingPhotos === 1 ? '' : 's'} to continue. A minimum of ${minPhotos} photo${minPhotos === 1 ? '' : 's'} is required.`
                    : null
            }
            case 3: {
                const pMin = parseFloat(formData.priceMin)
                const pAsk = parseFloat(formData.priceAsking)
                if (!isValidListingPrice(formData.priceAsking)) {
                    return isAuction
                        ? 'Please enter a valid estimated market value before continuing.'
                        : 'Please enter a valid asking price before continuing.'
                }
                if (formData.priceMin && (!Number.isFinite(pMin) || !isValidListingPrice(formData.priceMin))) {
                    return 'Please enter a valid minimum price.'
                }
                if (formData.priceMin && pMin > pAsk) {
                    return 'The minimum price cannot be higher than the asking price.'
                }
                return null
            }
            case 4: {
                if (!isAuction) return null
                if (!auctionSchedule.startTime && auctionSchedule.startTime !== 'NOW') {
                    return 'Please choose when the auction should start.'
                }
                if (auctionSchedule.startTime !== 'NOW') {
                    const startMs = new Date(auctionSchedule.startTime).getTime()
                    if (!Number.isFinite(startMs) || startMs <= Date.now()) {
                        return 'Please enter a valid future auction start date and time.'
                    }
                }
                if (!auctionSchedule.reservePrice.trim() || !Number.isFinite(Number(auctionSchedule.reservePrice)) || Number(auctionSchedule.reservePrice) <= 0) {
                    return 'Please enter a valid reserve price.'
                }
                if (!auctionSchedule.startingBid.trim() || !Number.isFinite(Number(auctionSchedule.startingBid)) || Number(auctionSchedule.startingBid) <= 0) {
                    return 'Please enter a valid opening bid.'
                }
                if (!auctionSchedule.minIncrement || !Number.isFinite(Number(auctionSchedule.minIncrement)) || Number(auctionSchedule.minIncrement) <= 0) {
                    return 'Please enter a valid minimum bid increment.'
                }
                if (auctionSchedule.buyItNowPrice
                    && (!Number.isFinite(Number(auctionSchedule.buyItNowPrice)) || Number(auctionSchedule.buyItNowPrice) <= 0)) {
                    return 'Please enter a valid Buy It Now price.'
                }
                return null
            }
            default:
                return null
        }
    }

    const validateStep = (): boolean => getStepValidationError() === null

    const [stepValidationMessage, setStepValidationMessage] = React.useState<string | null>(null)
    // New Retail and Auction listings open the guided form by default.
    // Website view reuses exactly the same saved form and current step.
    const [guidedFullScreen, setGuidedFullScreen] = React.useState(true)
    React.useEffect(() => {
        if (!sellingMethod) setGuidedFullScreen(true)
    }, [sellingMethod])
    React.useEffect(() => {
        if (!guidedFullScreen || !sellingMethod) return
        const previous = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => { document.body.style.overflow = previous }
    }, [guidedFullScreen, sellingMethod])

    const switchWizardView = () => {
        setGuidedFullScreen(prev => !prev)
        // Reposition inside the new scrolling context without clearing
        // any fields, the seller's draft or the current step.
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
            document.getElementById('listing-wizard-step-header')?.scrollIntoView({
                behavior: 'auto',
                block: 'start',
            })
        }))
    }

    /** Return the exact first unanswered input, not a generic page position. */
    const firstInvalidField = (step = currentStep): { field: string; label: string } | null => {
        if (step === 1) {
            const inputIssue = listingDetailsInputIssue(formData)
            if (inputIssue) return inputIssue
            if (isCaravan) {
                if (formData.vin.trim() && !/^[A-HJ-NPR-Z0-9]{17}$/i.test(formData.vin.trim())) return { field: 'vin', label: 'Optional VIN (17 characters if entered)' }
                const minimal: Array<[string, string, boolean]> = [
                    ['body', 'Body Type', !normalizeSellerBodyType(formData.bodyType, bodyTypeKeys)],
                    ['title', 'Listing Title', formData.title.trim().length < 5],
                    ['location', 'Location', !formData.location.trim()],
                    ['writeoff', 'Insurance Write-Off Status', !formData.writeOffCategory],
                    ['stolen', 'Stolen / Recovered', formData.stolenRecovered === null],
                    ['finance', 'Outstanding Finance', formData.hasOutstandingFinance === null],
                    ['keeper', 'Legal Owner', formData.isLegalRegisteredKeeper === null],
                    ['confirmation', 'Declaration Confirmation', !formData.declarationAcknowledged],
                    ['relationship', 'Authority to Sell', formData.isLegalRegisteredKeeper === false && !formData.notOwnerRelationship?.trim()],
                    ['estate', 'Estate Relationship', formData.isDepartedSale && !formData.departedRelationship?.trim()],
                ]
                const missing = minimal.find(([, , invalid]) => invalid)
                return missing ? { field: missing[0], label: missing[1] } : null
            }
            const required: Array<[string, string, boolean]> = [
                ['registration', 'Registration', !isCaravan && !formData.vrm.trim()],
                ['make', 'Make', !formData.make.trim()],
                ['model', 'Model', !formData.model.trim()],
                ['year', 'Year', !formData.year.trim()],
                ['condition', 'Condition', !formData.condition],
                ['serviceHistory', 'Service History', !formData.serviceHistory.trim()],
                ['mechanicalIssues', 'Known Mechanical Problems', !!faultDeclarationError(formData.mechanicalIssues, 'mechanical')],
                ['electricalIssues', 'Known Electrical Problems', !!faultDeclarationError(formData.electricalIssues, 'electrical')],
                ['numberOfKeys', 'Number of Keys', !formData.numberOfKeys.trim()],
                ['body', 'Body Type', formData.vehicleType !== 'MOTORCYCLE' && !normalizeSellerBodyType(formData.bodyType, bodyTypeKeys)],
                ['location', 'Location', !formData.location.trim()],
                ['mileage', 'Mileage', !isCaravan && !formData.mileage.trim()],
                ['fuel', 'Fuel Type', !isCaravan && !formData.fuelType],
                ['transmission', 'Transmission', !isCaravan && !normalizeSellerTransmission(formData.transmission)],
                ['title', 'Listing Title', !formData.title || formData.title.length < 5],
                ['description', 'Description', !formData.description.trim()],
                ['owners', 'Previous Keepers', !formData.owners],
                ['writeoff', 'Insurance Write-Off Status', !formData.writeOffCategory],
                ['stolen', 'Stolen / Recovered', formData.stolenRecovered === null],
                ['finance', 'Outstanding Finance', formData.hasOutstandingFinance === null],
                ['keeper', 'Registered Keeper', formData.isLegalRegisteredKeeper === null],
                ['relationship', 'Registered Keeper Relationship', formData.isLegalRegisteredKeeper === false && !formData.notOwnerRelationship?.trim()],
                ['estate', 'Estate / Departed Sale Relationship', formData.isDepartedSale && !formData.departedRelationship?.trim()],
                ['confirmation', 'Declaration Confirmation', !formData.declarationAcknowledged],
            ]
            const missing = required.find(([, , invalid]) => invalid)
            return missing ? { field: missing[0], label: missing[1] } : null
        }
        if (step === 2) return { field: 'photos', label: 'Photos' }
        if (step === 3) {
            const price = Number(formData.priceAsking)
            if (!isValidListingPrice(formData.priceAsking)) return { field: 'asking', label: isAuction ? 'Auction Value' : 'Asking Price' }
            if (formData.priceMin && (!isValidListingPrice(formData.priceMin) || Number(formData.priceMin) > price)) {
                return { field: 'minimum', label: 'Lower (Minimum) Price' }
            }
        }
        if (step === 4 && isAuction) {
            if (auctionSchedule.startTime !== 'NOW' && (!auctionSchedule.startTime || !Number.isFinite(new Date(auctionSchedule.startTime).getTime()) || new Date(auctionSchedule.startTime).getTime() <= Date.now())) return { field: 'start', label: 'Auction Start Date' }
            if (!(Number(auctionSchedule.reservePrice) > 0)) return { field: 'reserve', label: 'Reserve Price' }
            if (!(Number(auctionSchedule.startingBid) > 0)) return { field: 'auctionvalue', label: 'Auction Value' }
            if (!(Number(auctionSchedule.minIncrement) > 0)) return { field: 'increment', label: 'Minimum Bid Increment' }
            if (auctionSchedule.buyItNowPrice && !(Number(auctionSchedule.buyItNowPrice) > 0)) return { field: 'buy-now', label: 'Buy It Now Price' }
        }
        return null
    }

    /** Exact field anchors take precedence; labels cover custom SelectField controls. */
    const focusMissingField = (field: string) => {
        const anchorIds: Record<string, string> = {
            registration: 'listing-required-registration',
            make: 'listing-required-make',
            model: 'listing-required-model',
            year: 'listing-required-year',
            condition: 'vehicle-condition-field',
            serviceHistory: 'listing-required-service-history',
            numberOfKeys: 'listing-required-keys',
            mechanicalIssues: 'listing-required-mechanical-faults',
            electricalIssues: 'listing-required-electrical-faults',
            body: 'body-type-field',
            location: 'listing-required-location',
            mileage: 'listing-required-mileage',
            doors: 'listing-required-doors',
            seats: 'listing-required-seats',
            title: 'listing-required-title',
            description: 'listing-required-description',
            confirmation: 'seller-declaration-acknowledged',
            photos: 'listing-required-photos',
            asking: 'listing-required-asking',
            minimum: 'listing-required-minimum',
            start: 'listing-required-start',
            reserve: 'listing-required-reserve',
            increment: 'listing-required-increment',
            'buy-now': 'listing-required-buy-now',
        }
        const labels: Record<string, string> = {
            fuel: 'Fuel Type', transmission: 'Transmission', owners: 'Number of Owners',
            writeoff: 'Insurance Write-Off Status', stolen: 'reported stolen or recovered',
            finance: 'Outstanding Finance', keeper: isCaravan ? 'Legal Owner' : 'Registered Keeper',
            relationship: isCaravan ? 'Relationship to the caravan owner' : 'Relationship to the registered keeper',
            estate: 'Relationship to owner', auctionvalue: 'Estimated Market Value',
        }
        window.requestAnimationFrame(() => {
            const root = document.getElementById('listing-wizard-panel')
            let target = document.getElementById(anchorIds[field])
            if (!target && root && labels[field]) {
                const text = labels[field].toLowerCase()
                const label = [...root.querySelectorAll('label')].find(node =>
                    (node.textContent ?? '').trim().toLowerCase().includes(text)
                )
                target = (label?.closest('div.space-y-2') ?? label?.parentElement ?? null) as HTMLElement | null
            }
            if (!target) target = root?.querySelector<HTMLElement>('[data-listing-step-content]') ?? null
            if (!target) return
            const scrollTarget = field === 'confirmation' ? target.closest('label') ?? target : target
            scrollTarget.scrollIntoView({ behavior: 'smooth', block: 'center' })
            const detailsTarget = (field === 'mechanicalIssues' || field === 'electricalIssues')
                ? scrollTarget.querySelector<HTMLElement>('textarea') : null
            const focusTarget = detailsTarget ?? (scrollTarget.matches('input,select,textarea,button')
                ? scrollTarget as HTMLElement
                : scrollTarget.querySelector<HTMLElement>('input:not([type="hidden"]):not([disabled]),select:not([disabled]),textarea:not([disabled]),button:not([disabled])'))
            if (focusTarget) {
                focusTarget.focus({ preventScroll: true })
            } else {
                (scrollTarget as HTMLElement).tabIndex = -1
                ;(scrollTarget as HTMLElement).focus({ preventScroll: true })
            }
        })
    }

    const handleNext = () => {
        if (!validateStep()) {
            const validationError = getStepValidationError()
            setHasAttemptedNext(true)
            // Where sellers get stuck is as useful as where they drop —
            // a step failing validation repeatedly is a UX problem.
            trackEvent('listing_step_blocked', {
                listing_type: listingTypeLabel(formData.listingType),
                step: currentStep,
                step_name: WIZARD_STEPS.find(s => s.id === currentStep)?.title ?? String(currentStep),
                validation_error: validationError ?? 'unknown',
            })
            const missing = firstInvalidField()
            setStepValidationMessage(missing
                ? `Please complete ${missing.label} to continue. ${validationError ?? ''}`
                : validationError ?? 'Please complete the required information before proceeding.')
            if (missing) focusMissingField(missing.field)
            return
        }
        setHasAttemptedNext(false)
        setStepValidationMessage(null)
        trackEvent(SELLER_FUNNEL.LISTING_STEP_COMPLETED, {
            listing_type: listingTypeLabel(formData.listingType),
            step: currentStep,
            step_name: WIZARD_STEPS.find(s => s.id === currentStep)?.title ?? String(currentStep),
            total_steps: totalSteps,
        })
        setCurrentStep(prev => Math.min(prev + 1, totalSteps))
    }
    const confirmDamageNavigation = (): boolean => {
        if (currentStep !== 2 || !damageEntryPending) return true
        alert('Please save or cancel the current damage entry before leaving this step. Any photo upload must finish first.')
        return false
    }
    const handleBack = () => {
        if (confirmDamageNavigation()) setCurrentStep(prev => Math.max(prev - 1, 1))
    }
    const goToStep = (n: number) => {
        if (confirmDamageNavigation()) setCurrentStep(n)
    }

    const handleMethodClick = () => {
        if (!isAuthenticated) { setShowLoginModal(true); return }
        if (!isEmailVerified) {
            alert("Please verify your email address before creating a listing.")
            router.push("/auth/onboarding")
            return
        }
        if (profile?.role === 'DEALER' && !isVerifiedDealer) {
            alert("Your dealer account is pending KYC verification. Complete verification to start listing vehicles.")
            router.push('/dashboard/dealer')
            return
        }
        set("listingType", "CLASSIFIED")
        // Retail listings always start on the £1 BASIC tier. This must explicitly
        // overwrite FREE because users can switch back from the free Auction flow
        // and stale localStorage/HPI drafts may still carry the auction tier.
        set("badgeTier", "BASIC")
        setSellingMethod("list")
        trackEvent(SELLER_FUNNEL.LISTING_STARTED, {
            listing_type: 'retail',
            seller_role: profile?.role || 'UNKNOWN',
            valuation_id: valuationJourneyIdRef.current || undefined,
        })
        set("status", "ACTIVE")
    }


    React.useEffect(() => {
        if (isDashboard) return

        const handleStartFromLanding = (event: Event) => {
            const detail = (event as CustomEvent<{
                listingType?: "AUCTION" | "CLASSIFIED"
                vehicle?: Partial<FormData>
                valuation?: VehicleValuation | null
                dvlaVerified?: boolean
                valuationId?: string
            }>).detail

            if (!detail?.listingType || !detail.vehicle) return
            if (!isAuthenticated || !isEmailVerified) {
                const saved = saveSellerHandoff(
                    sessionStorage,
                    detail.listingType,
                    detail.vehicle as Record<string, unknown>,
                    detail.valuationId,
                    detail.dvlaVerified !== false,
                )
                if (!saved) {
                    alert("We could not temporarily save your vehicle details. Please enable session storage and try again.")
                    return
                }
                if (!isAuthenticated) setShowLoginModal(true)
                else router.push("/auth/onboarding")
                return
            }
            if (profile?.role === "DEALER" && !isVerifiedDealer) {
                alert("Your dealer account is pending KYC verification. Complete verification to start listing vehicles.")
                router.push("/dashboard/dealer")
                return
            }

            const listingType = detail.listingType
            const chosenPricing = parseSellPricingIntent(searchParams.get('sellMode'), searchParams.get('package'))
            const landingBadgeTier = listingType === "AUCTION" ? "FREE"
                : chosenPricing?.listingType === "CLASSIFIED" ? chosenPricing.badgeTier : "BASIC"
            // Explicit vehicle selection wins over a stale browser draft.
            draftRestoreAttemptedRef.current = true
            clearSellerHandoff(sessionStorage)
            const sameLandingVehicle = Boolean(normalizeVehicleRegistration(formData.vrm)
                && normalizeVehicleRegistration(formData.vrm) === normalizeVehicleRegistration(detail.vehicle.vrm))
            if (!sameLandingVehicle) {
                resetDamageJourney()
                setDamageOrigin('fresh')
                localStorage.removeItem(draftKeys.hpiDraftId)
            } else if (damageOrigin === 'pending') setDamageOrigin('fresh')
            setFormData(prev => {
                const sameVehicle = !!normalizeVehicleRegistration(prev.vrm)
                    && normalizeVehicleRegistration(prev.vrm) === normalizeVehicleRegistration(detail.vehicle?.vrm)
                const nextVehicleType = detail.vehicle?.vehicleType ?? (sameVehicle ? prev.vehicleType : 'CAR')
                const specs = resolveSellerVehicleSpecs(
                    prev,
                    { vrm: detail.vehicle?.vrm || '', transmission: detail.vehicle?.transmission, bodyType: detail.vehicle?.bodyType },
                    getBodyTypeKeysForVehicleType(nextVehicleType),
                )
                return {
                    ...(sameVehicle ? prev : INITIAL_FORM),
                    ...detail.vehicle,
                    ...(sameVehicle ? readDamageDraftProvenance(prev) : readDamageDraftProvenance(INITIAL_FORM)),
                    title: sameVehicle && prev.title ? prev.title : [
                        detail.vehicle?.year,
                        detail.vehicle?.make,
                        detail.vehicle?.model,
                        detail.vehicle?.variant,
                    ].filter(Boolean).join(' ').trim(),
                    vehicleType: nextVehicleType,
                    ...specs,
                    listingType,
                    badgeTier: landingBadgeTier,
                    status: "ACTIVE",
                }
            })
            const landingBase = detail.valuation ?? null
            setBaseValuation(landingBase)
            valuationBaseKeyRef.current = landingBase
                ? getValuationBaseKey(detail.vehicle, editId)
                : null
            setValuation(landingBase)
            setValuationError(null)
            if (detail.valuationId) {
                valuationJourneyIdRef.current = detail.valuationId
                valuationJourneyBaseKeyRef.current = getValuationBaseKey(detail.vehicle, editId)
            }
            const verifiedByDvla = detail.dvlaVerified !== false
            setDvlaSuccess(verifiedByDvla)
            setMotFeedback(motLookupMessage(detail.vehicle ?? {}))
            setDvlaError(verifiedByDvla ? null : "DVLA could not verify this registration. Review the manually entered vehicle details before continuing.")
            setSellingMethod("list")
            setCurrentStep(1)
            setHasAttemptedNext(false)

            trackEvent(SELLER_FUNNEL.LISTING_STARTED, {
                listing_type: listingType === "AUCTION" ? "auction" : "retail",
                seller_role: profile?.role || "UNKNOWN",
                entry_point: "sell_landing_valuation",
                valuation_id: detail.valuationId || valuationJourneyIdRef.current || undefined,
            })
        }

        window.addEventListener("carmazium:start-seller-listing", handleStartFromLanding as EventListener)
        return () => window.removeEventListener("carmazium:start-seller-listing", handleStartFromLanding as EventListener)
    }, [
        isDashboard,
        isAuthenticated,
        isEmailVerified,
        isVerifiedDealer,
        profile?.role,
        router,
        trackEvent,
        editId,
        searchParams,
    ])

    // Resume only the intentionally selected vehicle in this tab after a successful
    // sign-in/signup redirect. No market prices or user records were stored.
    React.useEffect(() => {
        if (isDashboard || editId || authLoading) return
        const pending = readSellerHandoff(sessionStorage)
        if (!pending) return
        // If the valuation clicked before this wizard finished mounting,
        // open the existing sign-in flow rather than dropping its payload.
        if (!isAuthenticated) {
            setShowLoginModal(true)
            return
        }
        if (!isEmailVerified) {
            router.push("/auth/onboarding")
            return
        }
        if (profile?.role === "DEALER" && !isVerifiedDealer) return

        const vehicle = pending.vehicle as Partial<FormData>
        const chosenPricing = parseSellPricingIntent(searchParams.get('sellMode'), searchParams.get('package'))
        const resumeBadgeTier = pending.listingType === "AUCTION" ? "FREE"
            : chosenPricing?.listingType === "CLASSIFIED" ? chosenPricing.badgeTier : "BASIC"
        draftRestoreAttemptedRef.current = true
        const samePendingVehicle = Boolean(normalizeVehicleRegistration(formData.vrm)
            && normalizeVehicleRegistration(formData.vrm) === normalizeVehicleRegistration(vehicle.vrm))
        if (!samePendingVehicle) {
            resetDamageJourney()
            setDamageOrigin('fresh')
            localStorage.removeItem(draftKeys.hpiDraftId)
        } else if (damageOrigin === 'pending') setDamageOrigin('fresh')
        setFormData(prev => {
            const sameVehicle = !!normalizeVehicleRegistration(prev.vrm)
                && normalizeVehicleRegistration(prev.vrm) === normalizeVehicleRegistration(vehicle.vrm)
            const nextVehicleType = vehicle.vehicleType ?? (sameVehicle ? prev.vehicleType : "CAR")
            const specs = resolveSellerVehicleSpecs(
                prev,
                { vrm: vehicle.vrm || "", transmission: vehicle.transmission, bodyType: vehicle.bodyType },
                getBodyTypeKeysForVehicleType(nextVehicleType),
            )
            return {
                ...(sameVehicle ? prev : INITIAL_FORM),
                ...vehicle,
                ...(sameVehicle ? readDamageDraftProvenance(prev) : readDamageDraftProvenance(INITIAL_FORM)),
                ...specs,
                title: sameVehicle && prev.title ? prev.title : [
                    vehicle.year, vehicle.make, vehicle.model, vehicle.variant,
                ].filter(Boolean).join(' ').trim(),
                vehicleType: nextVehicleType,
                listingType: pending.listingType,
                badgeTier: resumeBadgeTier,
                status: "ACTIVE",
            }
        })
        if (pending.valuationId) {
            valuationJourneyIdRef.current = pending.valuationId
            valuationJourneyBaseKeyRef.current = getValuationBaseKey(vehicle, editId)
        }
        setDvlaSuccess(pending.dvlaVerified)
        setMotFeedback(motLookupMessage(pending.vehicle))
        setDvlaError(pending.dvlaVerified ? null : "Review your vehicle details before continuing.")
        setSellingMethod("list")
        setCurrentStep(1)
        setHasAttemptedNext(false)
        clearSellerHandoff(sessionStorage)
        trackEvent(SELLER_FUNNEL.LISTING_STARTED, {
            listing_type: pending.listingType === "AUCTION" ? "auction" : "retail",
            seller_role: profile?.role || "UNKNOWN",
            entry_point: "post_auth_seller_resume",
            valuation_id: pending.valuationId,
        })
    }, [isDashboard, editId, authLoading, isAuthenticated, isEmailVerified, isVerifiedDealer, profile?.role, router, trackEvent, searchParams])

    // ─── Submit ──────────────────────────────────────────────────────────────────

    // handleSubmit has three top-level branches (edit / returning-from-HPI /
    // new listing), each of which ends in one of the same two outcomes. These
    // two helpers keep the event payloads identical across all six exit points
    // instead of copy-pasting the tracking call into each one.
    const trackListingSubmitted = (
        payload: CreateListingRequest,
        listingId: string,
        // 'published' is the admin path — no fee and no review queue, so the
        // listing goes straight to ACTIVE (see ListingsService.publishListing).
        outcome: 'pending_review' | 'awaiting_payment' | 'published',
    ) => {
        const listing_type = listingTypeLabel(payload.listingType)
        const common = {
            listing_type,
            listing_id: listingId,
            badge_tier: payload.badgeTier,
            make: payload.make,
            model: payload.model,
            year: payload.year,
            seller_role: profile?.role || 'UNKNOWN',
            valuation_id: valuationJourneyIdRef.current || undefined,
        }
        trackEvent(SELLER_FUNNEL.LISTING_SUBMITTED, { ...common, outcome })
        // Only a successfully published non-admin auction awaiting review
        // qualifies here; revisions retain the same listing-id dedupe key.
        if (listing_type === 'auction' && outcome === 'pending_review'
            && String(common.seller_role).toUpperCase() !== 'ADMIN') {
            trackEvent(SELLER_FUNNEL.QUALIFIED_SELLER_LISTING, {
                listing_id: listingId,
                listing_type: 'auction',
                qualification: 'auction_review',
                outcome: 'pending_review',
                seller_role: common.seller_role,
                transaction_id: `qualified_listing:${listingId}`,
            }, {
                // The email is passed only to Google Ads' Enhanced Conversion
                // path; it is never added to GA4, GTM or first-party analytics.
                googleAdsUserData: { email: user?.email || undefined },
            })
        }
        // Gate the path-specific events on listing_type, not on outcome —
        // a retail listing can also reach pending_review directly (already
        // paid, resubmitting after a rejection), and that's not an auction.
        if (listing_type === 'auction') {
            trackEvent(SELLER_FUNNEL.AUCTION_SUBMITTED, common)
        } else if (outcome === 'awaiting_payment') {
            trackEvent(SELLER_FUNNEL.LISTING_CHECKOUT_STARTED, common)
        }
    }

    const ensureAuctionScheduled = async (listingId: string, journey: ReturnType<typeof captureDamageJourney>) => {
        if (formData.listingType !== 'AUCTION') return

        // Existing scheduled auctions are already complete. Cancelled/ended
        // auctions (for example after admin rejection) are intentionally sent
        // through the same endpoint so the backend can restart the same row.
        if (existingAuctionStatus && !['CANCELLED', 'ENDED'].includes(existingAuctionStatus)) {
            return
        }

        const isImmediate = auctionSchedule.startTime === 'NOW'
        const startTimeIso = isImmediate
            ? new Date().toISOString()
            : new Date(auctionSchedule.startTime).toISOString()

        await journey.run(() => (apiClient('/auctions', {
            method: 'POST',
            body: JSON.stringify({
                listingId,
                startTime: startTimeIso,
                reservePrice: parseFloat(auctionSchedule.reservePrice),
                startingBid: parseFloat(auctionSchedule.startingBid),
                minIncrement: parseFloat(auctionSchedule.minIncrement),
                ...(auctionSchedule.buyItNowPrice
                    ? { buyItNowPrice: parseFloat(auctionSchedule.buyItNowPrice) }
                    : {}),
            }),
        }, journey.requestScope)))
        setExistingAuctionStatus('SCHEDULED')
    }

    const handleSubmit = async () => {
        if (!isAuthenticated) { setShowLoginModal(true); return }
        if (!isEmailVerified) { router.push("/auth/onboarding"); return }

        // A restored Review step has not necessarily passed the earlier form
        // gates during this session. Check all steps before any API/payment.
        for (const step of (formData.listingType === 'AUCTION' ? [1, 2, 3, 4] : [1, 2, 3])) {
            const error = getStepValidationError(step)
            if (error) {
                setCurrentStep(step)
                setHasAttemptedNext(true)
                setSubmitError(error)
                setStepValidationMessage(error)
                const missing = firstInvalidField(step)
                // Wait until the restored step is mounted before locating its control.
                if (missing) window.requestAnimationFrame(() => focusMissingField(missing.field))
                return
            }
        }

        const journey = captureDamageJourney()
        setIsSubmitting(true)
        setSubmitError(null)

        try {
            journey.assertCurrent()
            checkedDamagePayload()
            const priceAsking = parseFloat(formData.priceAsking)
            const isAuctionListing = formData.listingType === 'AUCTION'
            const priceMin = formData.priceMin ? parseFloat(formData.priceMin) : priceAsking
            const priceMax = priceAsking // Retail asking-price ceiling
            const displayPrice = priceAsking
            const validMotHistory = normalizeMotHistorySnapshot<ListingMotHistoryEntry>(formData.motHistory)

            const payload: CreateListingRequest = {
                ...getSellerDamageCreateFields(damageState, { vehicleType: formData.vehicleType, bodyType: formData.bodyType }) as Pick<CreateListingRequest, 'vehicleType' | 'bodyType' | 'damageModelIntent'>,
                title: formData.title,
                // For auctions this single price field is the seller's Estimated
                // Market Value / guide price. Retail-only offer bounds are omitted.
                price: displayPrice,
                ...(!isAuctionListing ? { priceMin, priceMax } : {}),
                // Request contract retains its numeric mileage field; the backend
                // persists NULL for a caravan rather than a fictitious zero.
                mileage: isCaravan ? null : parseInt(formData.mileage),
                year: formData.year ? parseInt(formData.year) : null,
                vrm: isCaravan ? '' : formData.vrm,
                vin: formData.vin || (isCaravan ? '' : undefined),
                images: formData.images,
                listingType: formData.listingType,
                partnerDistributionAccepted: accountNoticeRoute ? undefined : formData.declarationAcknowledged,
                partnerDisclosureVersion: accountNoticeRoute ? undefined : formData.declarationVersion,
                partnerDisclosureSha256: accountNoticeRoute ? undefined : formData.declarationVersion === PARTNER_DISCLOSURE.version ? PARTNER_DISCLOSURE_SHA256 : undefined,
                partnerDisclosureChannel: accountNoticeRoute ? undefined : 'WEB',
                make: formData.make || undefined,
                model: formData.model || undefined,
                description: formData.description || undefined,
                fuelType: formData.fuelType as any || undefined,
                transmission: normalizeSellerTransmission(formData.transmission) || undefined,
                bodyType: normalizeSellerBodyType(formData.bodyType, bodyTypeKeys) || undefined,
                color: formData.color || undefined,
                doors: formData.doors ? parseInt(formData.doors) : undefined,
                seats: formData.seats ? parseInt(formData.seats) : undefined,
                engineSize: formData.engineSize ? parseInt(formData.engineSize) : undefined,
                bhp: formData.bhp ? parseInt(formData.bhp) : undefined,
                features: formData.features.length > 0 ? formData.features : undefined,
                location: formData.location || undefined,
                ulezCompliant: formData.ulezCompliant ?? undefined,
                euroStandard: (formData.euroStandard as EuroStandardValue) || undefined,
                co2Emissions: formData.co2Emissions ? parseInt(formData.co2Emissions) : undefined,
                // DVLA extended fields
                motStatus: formData.motStatus || undefined,
                taxStatus: formData.taxStatus || undefined,
                motExpiryDate: formData.motExpiryDate || undefined,
                taxDueDate: formData.taxDueDate || undefined,
                markedForExport: formData.markedForExport ?? undefined,
                monthOfFirstRegistration: formData.monthOfFirstRegistration || undefined,
                firstUsedDate: formData.firstUsedDate || undefined,
                dateOfLastV5CIssued: formData.dateOfLastV5CIssued || undefined,
                wheelplan: formData.wheelplan || undefined,
                typeApproval: formData.typeApproval || undefined,
                motHistory: validMotHistory.length > 0 ? validMotHistory : undefined,
                officialVehicleData: formData.officialVehicleData,
                badgeTier: (formData.listingType === 'CLASSIFIED' && formData.badgeTier === 'FREE') ? 'BASIC' : formData.badgeTier,
                status: formData.status,
                vehicleType: formData.vehicleType as VehicleTypeValue,
                isImported: formData.isImported,
                condition: formData.condition as any || undefined,
                // Legal declarations
                stolenRecovered: formData.stolenRecovered ?? undefined,
                hasOutstandingFinance: formData.hasOutstandingFinance ?? undefined,
                isLegalRegisteredKeeper: formData.isLegalRegisteredKeeper ?? undefined,
                notOwnerRelationship: formData.notOwnerRelationship || undefined,
                writeOffCategory: (formData.writeOffCategory !== '' ? formData.writeOffCategory : 'NONE') as 'NONE' | 'CAT_S' | 'CAT_N' | 'CAT_A' | 'CAT_B',
                // Extended vehicle details
                variant: formData.variant || undefined,
                driveType: formData.driveType || undefined,
                numberOfKeys: formData.numberOfKeys ? parseInt(formData.numberOfKeys) : undefined,
                serviceHistory: formData.serviceHistory || undefined,
                mechanicalIssues: formData.mechanicalIssues.trim() || undefined,
                electricalIssues: formData.electricalIssues.trim() || undefined,
                owners: formData.owners || undefined,
                torqueNm: formData.torqueNm ? parseInt(formData.torqueNm) : undefined,
                topSpeedMph: formData.topSpeedMph ? parseInt(formData.topSpeedMph) : undefined,
                zeroTo60Mph: formData.zeroTo60Mph ? parseFloat(formData.zeroTo60Mph) : undefined,
                combinedMpg: formData.combinedMpg ? parseFloat(formData.combinedMpg) : undefined,
                extraUrbanMpg: formData.extraUrbanMpg ? parseFloat(formData.extraUrbanMpg) : undefined,
                bannerLabel: formData.bannerLabel || undefined,
                videoUrls: formData.videoUrls.length > 0 ? formData.videoUrls : undefined,
                isDepartedSale: formData.isDepartedSale || undefined,
                departedRelationship: formData.departedRelationship || undefined,
                deliveryAvailable: formData.deliveryAvailable,
                deliveryPricePerMile: formData.deliveryAvailable && formData.deliveryPricePerMile
                    ? parseFloat(formData.deliveryPricePerMile)
                    : null,
                deliveryMaxMiles: formData.deliveryAvailable && formData.deliveryMaxMiles
                    ? parseInt(formData.deliveryMaxMiles, 10)
                    : null,
            }

            // Generic listing PATCHes may only change seller-editable vehicle
            // fields. Lifecycle/commercial fields are handled by dedicated
            // publish/payment/auction endpoints and are deliberately stripped.
            const {
                status: _status,
                listingType: _listingType,
                badgeTier: _badgeTier,
                damageModelIntent: _damageModelIntent,
                ...editablePayload
            } = payload;

            if (editId) {
                const damagePayload = checkedDamagePayload(damageServerBinding ?? formData)
                // Update existing listing
                await journey.run(() => (apiClient<{ data: any }>(`/listings/${editId}`, {
                    method: 'PATCH',
                    body: JSON.stringify(editablePayload),
                }, journey.requestScope)))

                // Save damage records (overwrites previous damage for this listing)
                try {
                    await journey.run(() => (apiClient(`/damage/${editId}/save`, {
                        method: 'POST',
                        body: JSON.stringify(damagePayload),
                    }, journey.requestScope)))
                } catch (e) {
                    console.error('Failed to save damage records:', e)
                    throw new Error('Damage evidence was not saved. Listing remains a draft; retry before proceeding to publication or payment.')
                }

                sessionStorage.removeItem(`${draftKeys.hpiCheckout}:edit`)
                sessionStorage.removeItem(draftKeys.hpiCheckout)
                await journey.run(() => (ensureAuctionScheduled(editId, journey)))

                if (payload.badgeTier !== 'FREE') {
                    // Check if this listing already has a completed payment — avoid double-charging
                    const publish = await journey.run(() => (publishListing(editId, journey.requestScope)))
                    if (publish.activated) {
                        router.push('/dashboard/seller/listings')
                        return
                    }
                    if (publish.pendingReview) {
                        // Already paid (e.g. resubmitting after a rejection) — no need to charge again
                        trackListingSubmitted(payload, editId, 'pending_review')
                        setPendingReview({ title: payload.title, onContinue: () => router.push('/dashboard/seller/listings') })
                        return
                    }
                    // No completed payment found — go to Stripe
                    if (publish.paymentConfirmationPending) {
                        throw new Error('Your earlier £1 listing payment could not be verified yet. Please do not pay again. Check your payment receipt or contact CarMazium support with this listing.')
                    }
                    trackListingSubmitted(payload, editId, 'awaiting_payment')
                    const checkout = await journey.run(() => (createListingCheckoutSession(editId, payload.badgeTier as string, journey.requestScope)))
                    window.location.href = checkout.url
                    return
                }

                // FREE tier (auctions) — no payment step, so publishing (DRAFT/REJECTED
                // -> PENDING_REVIEW) is the whole submission, not something a webhook does.
                const auctionSubmission = await journey.run(() => (publishListing(editId, journey.requestScope)))
                trackListingSubmitted(payload, editId, auctionSubmission.pendingReview ? 'pending_review' : 'published')
                setPendingReview({ title: payload.title, onContinue: () => router.push('/dashboard/seller/listings') })
            } else if (draftListingId) {
                // User returned from HPI payment — update the existing draft listing instead of creating a new one
                const damagePayload = checkedDamagePayload(damageServerBinding ?? formData)
                const response = await journey.run(() => (apiClient<{ data: any }>(`/listings/${draftListingId}`, {
                    method: 'PATCH',
                    body: JSON.stringify(editablePayload),
                }, journey.requestScope)))
                const finalListingId = response.data.id
                const finalSlug = response.data.slug

                try {
                    await journey.run(() => (apiClient(`/damage/${finalListingId}/save`, {
                        method: 'POST',
                        body: JSON.stringify(damagePayload),
                    }, journey.requestScope)))
                } catch (e) {
                    console.error('Failed to save damage records:', e)
                    throw new Error('Damage evidence was not saved. Listing remains a draft; retry before proceeding to publication or payment.')
                }

                await journey.run(() => (ensureAuctionScheduled(finalListingId, journey)))

                if (payload.badgeTier !== 'FREE') {
                    // Check if this draft already has a completed payment — avoid double-charging
                    const publish = await journey.run(() => (publishListing(finalListingId, journey.requestScope)))
                    if (publish.activated) {
                        clearCompletedSellerDraft()
                        resetDamageJourney(); setDamageOrigin('fresh'); setFormData({ ...INITIAL_FORM })
                        setCurrentStep(1)
                        setSellingMethod(null)
                        router.push(`/buy-cars/${finalSlug}`)
                        return
                    }
                    if (publish.pendingReview) {
                        clearCompletedSellerDraft()
                        // Already paid (e.g. resubmitting after a rejection) — no need to charge again
                        trackListingSubmitted(payload, finalListingId, 'pending_review')
                        setPendingReview({
                            title: payload.title,
                            onContinue: () => {
                                resetDamageJourney(); setDamageOrigin('fresh'); setFormData({ ...INITIAL_FORM })
                                setCurrentStep(1)
                                setSellingMethod(null)
                                router.push('/dashboard/seller/listings')
                            },
                        })
                        return
                    }
                    // No completed payment — go to Stripe
                    if (publish.paymentConfirmationPending) {
                        throw new Error('Your earlier £1 listing payment could not be verified yet. Please do not pay again. Check your payment receipt or contact CarMazium support with this listing.')
                    }
                    trackListingSubmitted(payload, finalListingId, 'awaiting_payment')
                    const checkout = await journey.run(() => (createListingCheckoutSession(finalListingId, payload.badgeTier as string, journey.requestScope)))
                    window.location.href = checkout.url
                    return
                }

                // FREE tier (auctions) — no payment step, so publishing (DRAFT -> PENDING_REVIEW)
                // is the whole submission, not something a webhook does.
                const auctionSubmission = await journey.run(() => (publishListing(finalListingId, journey.requestScope)))
                trackListingSubmitted(payload, finalListingId, auctionSubmission.pendingReview ? 'pending_review' : 'published')
                clearCompletedSellerDraft()
                resetDamageJourney(); setDamageOrigin('fresh'); setFormData({ ...INITIAL_FORM })
                setCurrentStep(1)
                setSellingMethod(null)
                if (payload.listingType === 'AUCTION') {
                    // Full page load so every tracker sees the confirmation URL.
                    window.location.assign(AUCTION_SUBMITTED_URL)
                    return
                }
                setPendingReview({
                    title: payload.title,
                    onContinue: () => router.push('/dashboard/seller/listings'),
                })
            } else {
                // Brand-new auctions carry their schedule in this same POST /listings
                // request. The backend creates Listing + Auction explicitly inside
                // one Prisma transaction, so a failed Auction create rolls back
                // the Listing too. Existing/HPI drafts
                // still use ensureAuctionScheduled() above because their Listing
                // row already exists.
                const initialAuctionFields = formData.listingType === 'AUCTION'
                    ? {
                        auctionStartTime: auctionSchedule.startTime === 'NOW'
                            ? new Date().toISOString()
                            : new Date(auctionSchedule.startTime).toISOString(),
                        auctionReservePrice: parseFloat(auctionSchedule.reservePrice),
                        auctionMinIncrement: parseFloat(auctionSchedule.minIncrement),
                        auctionStartingBid: parseFloat(auctionSchedule.startingBid),
                        ...(auctionSchedule.buyItNowPrice
                            ? { auctionBuyItNowPrice: parseFloat(auctionSchedule.buyItNowPrice) }
                            : {}),
                    }
                    : {}

                // For paid tiers, create as DRAFT — the Stripe webhook activates it after payment.
                // Auction listings also remain DRAFT until publishListing() passes
                // readiness/HPI checks and submits them for admin review.
                const isPaidTier = payload.badgeTier !== 'FREE'
                const createPayload = {
                    ...(isPaidTier ? { ...payload, status: 'DRAFT' as const } : payload),
                    ...initialAuctionFields,
                }
                // If this VRM already belongs to one of this seller's auction
                // listings, do not create a duplicate Retail row. Ask the seller
                // to confirm the channel switch first; the backend re-checks all
                // auction safety rules again when they confirm.
                if (payload.listingType === 'CLASSIFIED') {
                    const conversion = await journey.run(() => (getRetailConversionCandidate(payload.vrm, journey.requestScope)))
                    if (conversion.candidate) {
                        if (!conversion.candidate.canConvert) {
                            if (conversion.candidate.existingRetailSlug) {
                                setSubmitError(
                                    conversion.candidate.blockedReason
                                    || 'This vehicle already has a Retail listing. Open that listing instead.',
                                )
                            } else {
                                setSubmitError(
                                    conversion.candidate.blockedReason
                                    || 'This auction cannot be switched to Retail at the moment.',
                                )
                            }
                            return
                        }

                        setConfirmCancelAuction(false)
                        setRetailActionError(null)
                        setRetailConversion({
                            candidate: conversion.candidate,
                            payload: {
                                ...payload,
                                listingType: 'CLASSIFIED',
                                status: 'DRAFT',
                                badgeTier: payload.badgeTier === 'FREE' ? 'BASIC' : payload.badgeTier,
                            },
                        })
                        return
                    }
                }

                const response = await journey.run(() => (createListing(createPayload, journey.requestScope)))
                const newListingId = response.data.id
                const canonical = acceptCreatedDamageDraft(response.data)
                // Explicit empty reports also carry schema/model identity. Reuse
                // was rejected above, so this cannot erase an older draft report.
                try {
                    const damagePayload = prepareSellerDamageSave({ records: damageRecords,
                        sourceBinding: damageRecords.length ? damageState : canonical, targetBinding: canonical })
                    await journey.run(() => (apiClient(`/damage/${newListingId}/save`, {
                        method: 'POST', body: JSON.stringify(damagePayload),
                    }, journey.requestScope)))
                } catch (error) {
                    if (isAuctionListing) setExistingAuctionStatus('SCHEDULED')
                    throw new Error('Damage details were not saved. Your existing draft and form have been kept; retry before publishing or paying.')
                }

                // No second /auctions request for a brand-new auction: it was
                // created atomically with the Listing above.
                if (isPaidTier) {
                    // Ask the server whether this listing actually needs paying for before
                    // sending anyone to Stripe. Admins list free, so publishListing() takes
                    // them straight to ACTIVE — without this call an admin hits checkout and
                    // the payments service rejects them with "Admin listings are free",
                    // leaving them stuck on this step with no way forward.
                    const publish = await journey.run(() => (publishListing(newListingId, journey.requestScope)))
                    if (publish.activated) {
                        clearCompletedSellerDraft()
                        trackListingSubmitted(payload, newListingId, 'published')
                        resetDamageJourney(); setDamageOrigin('fresh'); setFormData({ ...INITIAL_FORM })
                        setCurrentStep(1)
                        setSellingMethod(null)
                        router.push(response.data.slug ? `/buy-cars/${response.data.slug}` : '/dashboard/seller/listings')
                        return
                    }
                    if (publish.pendingReview) {
                        clearCompletedSellerDraft()
                        trackListingSubmitted(payload, newListingId, 'pending_review')
                        setPendingReview({
                            title: payload.title,
                            onContinue: () => {
                                resetDamageJourney(); setDamageOrigin('fresh'); setFormData({ ...INITIAL_FORM })
                                setCurrentStep(1)
                                setSellingMethod(null)
                                router.push('/dashboard/seller/listings')
                            },
                        })
                        return
                    }
                    // Redirect to Stripe — webhook moves the listing to PENDING_REVIEW on success
                    if (publish.paymentConfirmationPending) {
                        throw new Error('Your earlier £1 listing payment could not be verified yet. Please do not pay again. Check your payment receipt or contact CarMazium support with this listing.')
                    }
                    trackListingSubmitted(payload, newListingId, 'awaiting_payment')
                    const checkout = await journey.run(() => (createListingCheckoutSession(newListingId, payload.badgeTier as string, journey.requestScope)))
                    window.location.href = checkout.url
                    return
                }

                // FREE tier (auctions) — no payment step, so publishing (DRAFT -> PENDING_REVIEW)
                // is the whole submission. Show the same "under review" messaging as the
                // paid-tier checkout-success flow before sending them onward.
                const auctionSubmission = await journey.run(() => (publishListing(newListingId, journey.requestScope)))
                trackListingSubmitted(payload, newListingId, auctionSubmission.pendingReview ? 'pending_review' : 'published')
                clearCompletedSellerDraft()
                if (payload.listingType === 'AUCTION') {
                    // Full page load so every tracker sees the confirmation URL.
                    window.location.assign(AUCTION_SUBMITTED_URL)
                    return
                }
                setPendingReview({
                    title: payload.title,
                    onContinue: () => {
                        resetDamageJourney(); setDamageOrigin('fresh'); setFormData({ ...INITIAL_FORM })
                        setCurrentStep(1)
                        setSellingMethod(null)
                        router.push(payload.listingType === 'AUCTION' ? '/dashboard/seller/auctions' : '/dashboard/seller/listings')
                    },
                })
            }
        } catch (error: any) {
            if (!journey.current()) return
            console.error("Submission error:", error)
            // A seller who got all the way to Submit and then hit an error is
            // the most expensive kind of drop-off — surface it in the funnel.
            trackEvent('listing_submit_failed', {
                listing_type: listingTypeLabel(formData.listingType),
                badge_tier: formData.badgeTier,
                reason: error?.message || 'unknown',
            })
            if (error.message?.includes("Unauthorized") || error.message?.includes("401")) {
                setSubmitError("Please log in to create a listing.")
                setShowLoginModal(true)
            } else if (error.message?.includes("email") || error.message?.includes("verify")) {
                setSubmitError("Please verify your email address.")
                router.push("/auth/onboarding")
            } else {
                setSubmitError(error.message || "Failed to create listing. Please try again.")
            }
        } finally {
            if (journey.current()) setIsSubmitting(false)
        }
    }

    // The seller can add Retail alongside their existing Auction without
    // cancelling bids or leaving the vehicle they already entered. Reuse the
    // server's idempotent linked-listing flow and standard Stripe payment gate.
    const confirmLinkedRetail = async () => {
        if (!retailConversion || isCreatingLinkedRetail || isConvertingToRetail) return
        const { candidate, payload } = retailConversion
        const price = Number(payload.price)
        const tier = payload.badgeTier === 'STANDARD' || payload.badgeTier === 'PREMIUM'
            ? payload.badgeTier : 'BASIC'
        if (!Number.isFinite(price) || price <= 0) {
            setRetailActionError('Enter a valid Retail asking price before continuing.')
            return
        }
        const journey = captureDamageJourney()
        setRetailActionError(null)
        setIsCreatingLinkedRetail(true)
        let linkedListingId: string | null = null
        try {
            const sourceReport = await journey.run(() => (getDamageReport(candidate.listingId, journey.requestScope)))
            assertSellerDamageBinding(sourceReport, sourceReport)
            const ownsSourceForm = (editId || draftListingId) === candidate.listingId
            if (damageRecords.length && !ownsSourceForm) {
                setResumeDamageDraftId(candidate.listingId)
                throw new Error('Open the existing auction to update its condition report before adding Retail. Your newly entered damage remains in this form.')
            }
            if (ownsSourceForm && hasLocalDamageEvidenceRef.current) {
                const report = checkedDamagePayload(readDamageDraftProvenance(sourceReport))
                await journey.run(() => (apiClient(`/damage/${candidate.listingId}/save`, { method: 'POST', body: JSON.stringify(report) }, journey.requestScope)))
            }
            const result = await journey.run(() => (alsoListRetail(candidate.listingId, price, tier, journey.requestScope)))
            const savedLinkedId = result.linkedListingId
            linkedListingId = savedLinkedId
            const checkout = await journey.run(() => (createListingCheckoutSession(savedLinkedId, tier, journey.requestScope)))
            if (!checkout.url) throw new Error('Checkout did not return a payment link.')
            window.location.href = checkout.url
        } catch (error: any) {
            if (!journey.current()) return
            setRetailActionError(linkedListingId
                ? 'Your linked Retail draft was saved, but payment could not start. Open My Auctions and choose Resume Retail Payment. Do not upload the car or pay for a second listing.'
                : (error?.message || 'Could not add this vehicle to Retail. Please try again.'))
        } finally {
            if (journey.current()) setIsCreatingLinkedRetail(false)
        }
    }

    const confirmRetailConversion = async () => {
        if (!retailConversion) return
        if (editId && !damageEditLoaded) { setSubmitError('Reopen the listing to load its existing damage information before converting.'); return }

        const journey = captureDamageJourney()
        setIsConvertingToRetail(true)
        setSubmitError(null)

        try {
            const { candidate, payload } = retailConversion
            const sourceReport = await journey.run(() => (getDamageReport(candidate.listingId, journey.requestScope)))
            assertSellerDamageBinding(sourceReport, sourceReport)
            const ownsSourceForm = (editId || draftListingId) === candidate.listingId
            if (damageRecords.length && !ownsSourceForm) {
                setResumeDamageDraftId(candidate.listingId)
                throw new Error('Open the saved auction to edit its condition report before changing its listing channel. Your current damage entries have been kept.')
            }
            const changedDamage = ownsSourceForm && hasLocalDamageEvidenceRef.current
                ? checkedDamagePayload(readDamageDraftProvenance(sourceReport)) : null
            const result = await journey.run(() => (convertAuctionToRetail(candidate.listingId, {
                ...payload,
                listingType: 'CLASSIFIED',
                status: 'DRAFT',
                badgeTier: payload.badgeTier === 'FREE' ? 'BASIC' : payload.badgeTier,
                confirmAuctionCancellation: true,
            }, journey.requestScope)))

            // An untouched conversion retains its inherited report. Explicit
            // edits to that same loaded source include intentional empty reports.
            if (changedDamage) {
                const destination = await journey.run(() => (getDamageReport(result.listingId, journey.requestScope)))
                assertSellerDamageBinding(sourceReport, destination)
                await journey.run(() => (apiClient(`/damage/${result.listingId}/save`, { method: 'POST', body: JSON.stringify(changedDamage) }, journey.requestScope)))
            }

            setRetailConversion(null)

            // Use the normal Retail publish/payment gate after conversion. This
            // prevents the channel switch from bypassing either the listing fee
            // or admin review.
            const publish = await journey.run(() => (publishListing(result.listingId, journey.requestScope)))
            if (publish.activated) {
                trackListingSubmitted(payload, result.listingId, 'published')
                localStorage.removeItem(draftKeys.draft)
            localStorage.removeItem(draftKeys.auctionSchedule)
                localStorage.removeItem(draftKeys.step)
                router.push(result.slug ? `/buy-cars/${result.slug}` : '/dashboard/seller/listings')
                return
            }
            if (publish.pendingReview) {
                trackListingSubmitted(payload, result.listingId, 'pending_review')
                setPendingReview({
                    title: payload.title,
                    onContinue: () => router.push('/dashboard/seller/listings'),
                })
                return
            }

            if (publish.paymentConfirmationPending) {
                throw new Error('Your earlier £1 listing payment could not be verified yet. Please do not pay again. Check your payment receipt or contact CarMazium support with this listing.')
            }
            trackListingSubmitted(payload, result.listingId, 'awaiting_payment')
            const checkout = await journey.run(() => (createListingCheckoutSession(
                result.listingId,
                (payload.badgeTier === 'FREE' ? 'BASIC' : payload.badgeTier) as string, journey.requestScope,
            )))
            window.location.href = checkout.url
        } catch (error: any) {
            if (!journey.current()) return
            console.error("Auction to Retail conversion error:", error)
            setSubmitError(error?.message || "Could not switch this auction to a Retail listing. Please try again.")
            setRetailConversion(null)
        } finally {
            if (journey.current()) setIsConvertingToRetail(false)
        }
    }

    const existingListingGuidance = submitError ? getExistingListingGuidance(submitError) : null

    // ─── Shared ──────────────────────────────────────────────────────────────────

    const inputCls = "bg-[var(--bg-input)] border-[var(--border-default)] placeholder:text-[var(--text-secondary)] focus:border-primary text-base md:text-sm"
    const doorsInvalid = hasAttemptedNext && !isCaravan && (!/^\d+$/.test(formData.doors.trim()) || Number(formData.doors) < 2 || Number(formData.doors) > 8)
    const seatsInvalid = hasAttemptedNext && !isCaravan && (!/^\d+$/.test(formData.seats.trim()) || Number(formData.seats) < 1 || Number(formData.seats) > 20)

    // ─── Login Modal ─────────────────────────────────────────────────────────────

    // Return to /sell with the chosen channel and package (from Pricing or the
    // header) so signing in doesn't silently reset a Premium choice to Basic.
    // Only those two known parameters are carried, encoded as one internal path.
    const sellReturnPath = () => {
        const keep = new URLSearchParams()
        const mode = searchParams.get('sellMode')
        const pkg = searchParams.get('package')
        if (mode === 'retail' || mode === 'auction') keep.set('sellMode', mode)
        if (mode === 'retail' && pkg && /^(basic|standard|premium)$/i.test(pkg)) keep.set('package', pkg.toLowerCase())
        const query = keep.toString()
        return encodeURIComponent(query ? `/sell?${query}` : '/sell')
    }

    const LoginModal = () => !showLoginModal ? null : (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-5" onClick={() => setShowLoginModal(false)}>
            <div className="glass-card p-8 max-w-md w-full relative" onClick={(e) => e.stopPropagation()}>
                <div className="w-20 h-20 bg-primary/20 rounded-full flex items-center justify-center mx-auto mb-6 text-primary shadow-neon">
                    <Car size={40} />
                </div>
                <h2 className="text-2xl font-bold font-heading mb-3 text-center">Sign In to List</h2>
                <p className="text-[var(--text-muted)] mb-6 text-center text-sm">Create an account to add your listing safely.</p>
                <div className="space-y-3">
                    <Button onClick={() => { setShowLoginModal(false); router.push(`/auth/login?redirect=${sellReturnPath()}`) }} className="w-full shadow-neon">Log In</Button>
                    <Button variant="outline" className="w-full border-[var(--border-default)] text-[var(--text-muted)] hover:text-primary dark:hover:text-white" onClick={() => { setShowLoginModal(false); router.push(`/auth/signup?redirect=${sellReturnPath()}`) }}>Create Account</Button>
                </div>
            </div>
        </div>
    )

    const RetailConversionModal = () => {
        if (!retailConversion) return null

        const { candidate, payload } = retailConversion
        const activeAuction = candidate.auctionStatus === 'ACTIVE' || candidate.auctionStatus === 'SCHEDULED'
        const draftAuction = candidate.auctionStatus === 'DRAFT'
        const busy = isConvertingToRetail || isCreatingLinkedRetail
        const tier = payload.badgeTier === 'PREMIUM'
            ? 'Premium £25'
            : payload.badgeTier === 'STANDARD'
                ? 'Standard £10'
                : 'Basic £1'
        const closeModal = () => {
            if (busy) return
            setConfirmCancelAuction(false)
            setRetailActionError(null)
            setRetailConversion(null)
        }

        return (
            <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[70] flex items-center justify-center p-3 sm:p-5">
                <div className="glass-card p-0 max-w-lg w-full max-h-[92dvh] overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="retail-conversion-title">
                    <div className="p-5 sm:p-6 border-b border-[var(--border-default)] flex items-start gap-4">
                        <div className="w-12 h-12 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
                            <Tag className="text-emerald-500" size={24}/>
                        </div>
                        <div>
                            <h3 id="retail-conversion-title" className="text-xl font-bold font-heading">
                                {activeAuction ? 'List in Retail without losing your Auction' : 'Switch this vehicle to Retail?'}
                            </h3>
                            <p className="text-sm text-[var(--text-muted)] mt-1">{candidate.title}</p>
                        </div>
                    </div>
                    <div className="p-5 sm:p-6 space-y-4">
                        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-4 text-sm">
                            <p><strong>Retail asking price:</strong> {formatPrice(Number(payload.price))}</p>
                            <p className="mt-1"><strong>Retail package:</strong> {tier}</p>
                            <p className="text-[var(--text-muted)] mt-2">
                                A Retail listing is subject to its normal payment and CarMazium review before going live.
                            </p>
                        </div>

                        {activeAuction ? (
                            <>
                                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4 space-y-3">
                                    <div>
                                        <p className="text-xs font-bold uppercase tracking-wide text-emerald-400">Option 1 · Keep both listings</p>
                                        <p className="font-bold text-[var(--text-primary)] mt-1">Keep Auction running and also list in Retail</p>
                                        <p className="text-sm text-[var(--text-secondary)] mt-2">
                                            Your current Auction remains unchanged. CarMazium copies the vehicle details into a separate Retail draft, uses the asking price and package shown above, and takes you to the normal payment step.
                                        </p>
                                    </div>
                                    <Button
                                        type="button"
                                        disabled={busy}
                                        onClick={confirmLinkedRetail}
                                        className="w-full min-h-[48px] bg-emerald-600 hover:bg-emerald-700 border-none"
                                    >
                                        {isCreatingLinkedRetail
                                            ? <><Loader2 size={16} className="mr-2 animate-spin"/>Preparing Retail checkout...</>
                                            : <>Keep Auction &amp; Also List Retail <ArrowRight size={16} className="ml-2"/></>}
                                    </Button>
                                </div>

                                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
                                    <div>
                                        <p className="text-xs font-bold uppercase tracking-wide text-amber-400">Option 2 · Replace the Auction</p>
                                        <p className="font-bold text-[var(--text-primary)] mt-1">Switch to Retail only</p>
                                        <p className="text-sm text-[var(--text-secondary)] mt-2">
                                            This option cancels the existing Auction and changes its listing to Retail.
                                            {candidate.hasActiveBids ? ' Existing bids will be closed and bidders notified.' : ''}
                                            {' '}Only choose it if you no longer want this vehicle in Auction.
                                        </p>
                                    </div>
                                    {!confirmCancelAuction ? (
                                        <Button
                                            type="button"
                                            variant="outline"
                                            disabled={busy}
                                            onClick={() => { setRetailActionError(null); setConfirmCancelAuction(true) }}
                                            className="w-full min-h-[44px] border-amber-500/40 text-amber-400"
                                        >
                                            Switch to Retail Only (Cancel Auction)
                                        </Button>
                                    ) : (
                                        <div role="alert" className="rounded-lg border border-red-500/50 bg-red-500/10 p-3 space-y-3">
                                            <p className="text-sm font-bold text-red-400">Confirm cancellation of this Auction?</p>
                                            <p className="text-xs text-[var(--text-secondary)]">
                                                The current Auction will be closed. You cannot keep its existing bids running after this switch.
                                            </p>
                                            <div className="flex flex-col sm:flex-row gap-2">
                                                <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmCancelAuction(false)}>Go Back</Button>
                                                <Button type="button" disabled={busy} onClick={confirmRetailConversion} className="bg-red-700 hover:bg-red-800 border-none">
                                                    {isConvertingToRetail
                                                        ? <><Loader2 size={16} className="mr-2 animate-spin"/>Switching...</>
                                                        : 'Confirm: Cancel Auction & Switch'}
                                                </Button>
                                            </div>
                                        </div>
                                    )}
                                    <p className="text-xs text-[var(--text-muted)]">
                                        An Auction with a winner or a met reserve cannot be switched; CarMazium enforces these restrictions before cancellation.
                                    </p>
                                </div>
                            </>
                        ) : (
                            <>
                                <div className="rounded-xl border border-primary/25 bg-primary/5 p-4">
                                    <p className="font-bold">
                                        {draftAuction ? 'An Auction draft already exists for this vehicle.' : 'Your previous Auction is already closed.'}
                                    </p>
                                    <p className="text-sm text-[var(--text-muted)] mt-2">
                                        CarMazium will reuse the existing vehicle for Retail instead of creating a duplicate.
                                    </p>
                                </div>
                                <Button type="button" disabled={busy} onClick={confirmRetailConversion}
                                    className="w-full min-h-[48px] bg-emerald-600 hover:bg-emerald-700 border-none">
                                    {isConvertingToRetail
                                        ? <><Loader2 size={16} className="mr-2 animate-spin"/>Switching...</>
                                        : <>Switch to Retail &amp; Continue <ArrowRight size={16} className="ml-2"/></>}
                                </Button>
                            </>
                        )}

                        {retailActionError && (
                            <div role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 p-3">
                                <p className="text-sm text-red-400">{retailActionError}</p>
                                <Link href="/dashboard/seller/auctions" className={buttonVariants({ variant: "outline", size: "sm", className: "mt-2" })}>
                                    Open My Auctions
                                </Link>
                            </div>
                        )}
                        <Button type="button" variant="outline" disabled={busy} onClick={closeModal} className="w-full min-h-[44px]">
                            {activeAuction ? 'Not Now — Keep Existing Auction' : 'Not Now — Return to Listing'}
                        </Button>
                    </div>
                </div>
            </div>
        )
    }

    // ─── HPI Payment Modal ───────────────────────────────────────────────────────

    const HpiPaymentModal = () => (!showHpiModal || isHpiUnlocked) ? null : (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-5" onClick={() => !isProcessingPayment && setShowHpiModal(false)}>
            <div className="glass-card p-0 max-w-md w-full relative overflow-hidden flex flex-col text-left" onClick={(e) => e.stopPropagation()}>
                {/* Header */}
                <div className="bg-[var(--bg-card)] p-5 border-b border-[var(--border-default)] flex justify-between items-center">
                    <h3 className="text-lg font-bold text-[var(--text-primary)] flex items-center gap-2"><CreditCard size={18} className="text-primary"/> Secure Checkout</h3>
                    <button disabled={isProcessingPayment} type="button" onClick={() => setShowHpiModal(false)} className="text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors">
                        <X size={20} />
                    </button>
                </div>
                
                {/* Body */}
                <div className="p-6">
                     <div className="flex justify-between items-center mb-6">
                         <div>
                             <p className="text-[var(--text-primary)] font-bold">Vehicle History Report</p>
                             <p className="text-xs text-[var(--text-muted)] mt-1">Prepared by our team while your listing is reviewed</p>
                         </div>
                         <div className="text-xl font-black">£9.99</div>
                     </div>
                     
                     <div className="space-y-4 mb-6">
                          {/* Card Input */}
                          <div className="space-y-1.5 bg-[var(--bg-input)] p-4 rounded-xl border border-[var(--border-default)]">
                              <label className="text-xs font-bold text-[var(--text-muted)] uppercase">Card Details</label>
                              <div className="h-10 bg-black/20 rounded border border-[var(--border-default)] flex items-center px-3">
                                  <Lock size={14} className="text-[var(--text-muted)] mr-2" />
                                  <span className="text-[var(--text-muted)] text-sm">•••• •••• •••• ••••</span>
                              </div>
                          </div>
                          
                     </div>
                     
                     <Button
                         disabled={isProcessingPayment}
                         onClick={async () => {
                             if (!formData.vrm) {
                                 alert("Please enter a VRM first.")
                                 return
                             }
                             const journey = captureDamageJourney()
                             setIsProcessingPayment(true)
                             try {
                                 journey.assertCurrent()
                                 checkedDamagePayload()
                                 // Need a listing ID for HPI checkout — create a draft first if we don't have one.
                                 // Do not create that draft ahead of an auction → Retail switch:
                                 // the final submit flow owns the destructive confirmation and reuses
                                 // the existing listing row instead of producing a duplicate.
                                 let listingId = editId || draftListingId
                                 if (!user?.id || activeDraftOwnerRef.current !== user.id) throw new Error("Please sign in before requesting a vehicle history report.")
                                 if (listingId) {
                                     const existingHistoryListingId = listingId
                                     const report = await journey.run(() => (getDamageReport(existingHistoryListingId, journey.requestScope)))
                                     assertSellerDamageBinding(damageState, report, damageRecords)
                                 }
                                 if (!listingId) {
                                     if (formData.vehicleType !== 'MOTORCYCLE' && !normalizeSellerBodyType(formData.bodyType, bodyTypeKeys)) {
                                         throw new Error('Choose the vehicle body shape before requesting its history report.')
                                     }
                                     if (formData.listingType === 'CLASSIFIED') {
                                         const conversion = await journey.run(() => (getRetailConversionCandidate(formData.vrm, journey.requestScope)))
                                         if (conversion.candidate) {
                                             alert(
                                                 conversion.candidate.canConvert
                                                     ? 'This registration already belongs to your auction listing. Submit this Retail form first so CarMazium can safely switch and reuse that listing; then add the optional vehicle history check from the Retail draft.'
                                                     : (conversion.candidate.blockedReason || 'This vehicle cannot be changed to a Retail listing at the moment.'),
                                             )
                                             setIsProcessingPayment(false)
                                             return
                                         }
                                     }

                                     const draft = await journey.run(() => (createListing({
                                         title: formData.title || `${formData.make || ''} ${formData.model || ''} ${formData.year || ''}`.trim() || formData.vrm,
                                         price: parseFloat(formData.priceAsking) || 1,
                                         mileage: parseInt(formData.mileage) || 0,
                                         year: parseInt(formData.year) || new Date().getFullYear(),
                                         vrm: formData.vrm,
                                         images: formData.images,
                                         listingType: formData.listingType,
                                         make: formData.make || undefined,
                                         model: formData.model || undefined,
                                         status: 'DRAFT',
                                         badgeTier: (formData.listingType === 'CLASSIFIED' && formData.badgeTier === 'FREE') ? 'BASIC' : formData.badgeTier,
                                         ...getSellerDamageCreateFields(damageState, { vehicleType: formData.vehicleType, bodyType: formData.bodyType }) as Pick<CreateListingRequest, 'vehicleType' | 'bodyType' | 'damageModelIntent'>,
                                     }, journey.requestScope)))
                                     acceptCreatedDamageDraft(draft.data)
                                     listingId = draft.data.id
                                 }
                                 const historyListingId = listingId
                                 if (!historyListingId) throw new Error('A saved vehicle is required before checkout.')
                                 const binding = createHpiBinding(formData.vrm, historyListingId)
                                 if (!binding) throw new Error("Please confirm a valid registration before checkout.")
                                 const checkout = await journey.run(() => (createHpiCheckoutSession(formData.vrm, historyListingId, journey.requestScope)))
                                 if (editId) {
                                     sessionStorage.setItem(`${draftKeys.hpiCheckout}:edit`, JSON.stringify({
                                         ownerId: user.id, workspace: damageWorkspace,
                                         editId, editSlug,
                                         form: buildSellerDamageDraft({ ...formData, damageBoundListingId: historyListingId }, damageState),
                                         auctionSchedule,
                                     }))
                                 } else {
                                     localStorage.setItem(draftKeys.hpiDraftId, historyListingId)
                                     sessionStorage.removeItem(`${draftKeys.hpiCheckout}:edit`)
                                 }
                                 sessionStorage.setItem(draftKeys.hpiCheckout, JSON.stringify(binding))
                                 window.location.href = checkout.url
                             } catch (err: any) {
                                 if (!journey.current()) return
                                 console.error("HPI Checkout error:", err)
                                 alert(err.message || "Failed to start checkout. Please try again.")
                                 setIsProcessingPayment(false)
                             }
                         }}
                         className="w-full bg-primary hover:bg-primary/90 text-white font-bold py-6 text-lg relative overflow-hidden group shadow-neon border-none"
                     >
                         {isProcessingPayment ? (
                             <><Loader2 className="animate-spin mr-2" size={18} /> Redirecting to Stripe...</>
                         ) : (
                             <>Pay Securely with Stripe <ArrowRight className="ml-2 group-hover:translate-x-1 transition-transform" size={18}/></>
                         )}
                     </Button>
                </div>
            </div>
        </div>
    )

    // ─── Landing (method selection) ───────────────────────────────────────────────

    if (!sellingMethod) {
        return (
            <>
                <LoginModal />
                <RetailConversionModal />
                <HpiPaymentModal />
                <PendingReviewModal open={!!pendingReview} listingTitle={pendingReview?.title} onContinue={() => pendingReview?.onContinue()} />
                <div className={`relative ${isDashboard ? 'pb-12 w-full' : 'min-h-screen pt-24 pb-12'}`}>
                    {/* Background Effects */}
                    {!isDashboard && <div className="fixed inset-0 -z-10" style={{ background: 'var(--bg-body)' }} />}
                    <div className="container mx-auto px-5 max-w-4xl">
                        <div className="text-center mb-14">
                            <p className="text-xs font-black uppercase tracking-widest text-primary mb-3">
                                {isDashboard ? "Choose Your Listing Method" : "Step 2 · Choose How to Sell"}
                            </p>
                            <h2 className="text-4xl md:text-5xl font-black font-heading mb-4 tracking-tight">Choose How You Want to Sell</h2>
                            <p className="text-lg text-[var(--text-muted)] max-w-2xl mx-auto">
                                Use the free dealer auction for verified motor-trade bids or advertise directly to retail buyers from £1.
                            </p>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-3xl mx-auto">
                            {/* Auction card */}
                            <div
                                onClick={() => {
                                    if (!isAuthenticated) { setShowLoginModal(true); return }
                                    if (!isEmailVerified) { router.push("/auth/onboarding"); return }
                                    if (profile?.role === 'DEALER' && !isVerifiedDealer) {
                                        alert("Your dealer account is pending KYC verification. Complete verification to start listing vehicles.")
                                        router.push('/dashboard/dealer')
                                        return
                                    }
                                    set("listingType", "AUCTION")
                                    set("badgeTier", "FREE")
                                    setSellingMethod("list")
                                    set("status", "ACTIVE")
                                    trackEvent(SELLER_FUNNEL.LISTING_STARTED, {
                                        listing_type: 'auction',
                                        seller_role: profile?.role || 'UNKNOWN',
                                        valuation_id: valuationJourneyIdRef.current || undefined,
                                    })
                                }}
                                className="relative group cursor-pointer"
                            >
                                {/* £100 incentive stamp — bleeds over the card's corner, so it lives
                                    outside the card's own overflow-hidden wrapper rather than inside it */}
                                <div className="absolute -top-7 right-0 sm:-right-7 z-20 w-28 h-28 sm:w-32 sm:h-32 rotate-[12deg] drop-shadow-xl pointer-events-none">
                                    <Image src="/assets/images/auction-100-stamp.webp" alt="£100 seller reward for qualifying completed auction sales after approved handover" fill className="object-contain" />
                                </div>
                                <div className="relative dealer-glass-card p-8 transition-all duration-300 overflow-hidden rounded-2xl h-full flex flex-col border-orange-500/20 hover:border-orange-500/50 hover:shadow-[0_10px_40px_rgba(249,115,22,0.15)]">
                                    <div className="absolute top-0 right-0 w-40 h-40 bg-orange-500/10 rounded-full blur-3xl -z-10 group-hover:bg-orange-500/20 transition-colors" />
                                    <div className="absolute top-3 left-1/2 -translate-x-1/2 z-10">
                                        <span className="flex items-center gap-1 bg-orange-500/20 border border-orange-500/40 text-orange-400 text-[9px] font-bold px-2 py-1 rounded-full whitespace-nowrap">
                                            <span className="w-1.5 h-1.5 bg-orange-400 rounded-full animate-pulse shrink-0" /> LIVE BIDDING
                                        </span>
                                    </div>
                                    <div className="w-16 h-16 bg-orange-500/10 rounded-2xl flex items-center justify-center mb-6 border border-orange-500/20 group-hover:border-orange-500/50 group-hover:shadow-[0_0_30px_rgba(249,115,22,0.2)] transition-all">
                                        <Gavel className="w-8 h-8 text-orange-400" />
                                    </div>
                                    <h2 className="text-2xl font-bold mb-2 font-heading">Auction</h2>
                                    <p className="text-[var(--text-muted)] mb-4 text-sm">Let verified motor dealers bid for your vehicle in real time. Live auctions include anti-snipe protection.</p>
                                    {/* Bidding notice */}
                                    <div className="flex items-start gap-2 mb-5 px-3 py-2.5 rounded-lg border text-xs bg-orange-500/5 border-orange-500/20 text-orange-300/80">
                                        <Shield size={12} className="shrink-0 mt-0.5" />
                                        <span>Only <strong>verified dealers</strong> can bid. Open to all registered sellers to list.</span>
                                    </div>
                                    <ul className="space-y-2.5 mb-6 text-[var(--text-secondary)] flex-1">
                                        <li className="flex items-center gap-2.5 text-sm"><CheckCircle size={15} className="shrink-0 text-orange-400" /> Free to list</li>
                                        <li className="flex items-center gap-2.5 text-sm"><CheckCircle size={15} className="shrink-0 text-orange-400" /> Real-time live bidding</li>
                                        <li className="flex items-center gap-2.5 text-sm"><CheckCircle size={15} className="shrink-0 text-orange-400" /> Anti-snipe protection</li>
                                        <li className="flex items-center gap-2.5 text-sm"><CheckCircle size={15} className="shrink-0 text-orange-400" /> Set your reserve price</li>
                                        <li className="flex items-center gap-2.5 text-sm"><CheckCircle size={15} className="shrink-0 text-orange-400" /> Connect with winner via chat</li>
                                    </ul>
                                    <Button className="w-full py-4 border-0 bg-orange-600 hover:bg-orange-500 group-hover:shadow-[0_0_20px_rgba(249,115,22,0.4)]">
                                        <span>List for Auction</span><Gavel className="ml-2 h-4 w-4" />
                                    </Button>
                                </div>
                            </div>

                            {/* Retail Listing card */}
                            <div
                                onClick={handleMethodClick}
                                className="relative cursor-pointer group"
                            >
                                <div className="relative dealer-glass-card p-8 border-[var(--border-default)] hover:border-primary/40 transition-all duration-300 overflow-hidden hover:shadow-[0_10px_40px_rgba(237,28,36,0.15)] rounded-2xl h-full flex flex-col">
                                    <div className="absolute top-0 right-0 w-40 h-40 bg-primary/10 rounded-full blur-3xl -z-10 group-hover:bg-primary/20 transition-colors" />
                                    <div className="w-16 h-16 bg-[var(--bg-input)] rounded-2xl flex items-center justify-center mb-6 border border-[var(--border-default)] group-hover:border-primary/50 group-hover:shadow-[0_0_30px_rgba(237,28,36,0.2)] transition-all">
                                        <List className="text-primary w-8 h-8" />
                                    </div>
                                    <h2 className="text-2xl font-bold mb-2 font-heading">Retail Listing</h2>
                                    <p className="text-[var(--text-muted)] mb-6 text-sm">Set your asking price and let buyers submit offers. You choose who to accept.</p>
                                    <ul className="space-y-2.5 mb-6 text-[var(--text-secondary)] flex-1">
                                        <li className="flex items-center gap-2.5 text-sm"><CheckCircle size={15} className="text-emerald-400 shrink-0" /> Starting from £1</li>
                                        <li className="flex items-center gap-2.5 text-sm"><CheckCircle size={15} className="text-emerald-400 shrink-0" /> Registration lookup for motor vehicles</li>
                                        <li className="flex items-center gap-2.5 text-sm"><CheckCircle size={15} className="text-emerald-400 shrink-0" /> Set your own asking price</li>
                                        <li className="flex items-center gap-2.5 text-sm"><CheckCircle size={15} className="text-emerald-400 shrink-0" /> Reach retail buyers across the UK</li>
                                    </ul>
                                    <Button className="w-full py-4 group-hover:shadow-neon">Start Listing <ArrowRight className="ml-2 h-4 w-4" /></Button>
                                </div>
                            </div>
                        </div>

                        {/* Steps explanation */}
                        <div className="mt-24 grid grid-cols-2 md:grid-cols-4 gap-6 text-center">
                            {STEPS.map((s) => (
                                <div key={s.id} className="p-5 glass-card">
                                    <div className="w-10 h-10 rounded-full bg-primary/10 border border-primary/30 flex items-center justify-center mx-auto mb-3">
                                        <span className="text-primary font-black text-sm">{s.id}</span>
                                    </div>
                                    <p className="text-[var(--text-primary)] font-semibold text-sm">{s.title}</p>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </>
        )
    }

    // ─── Wizard ───────────────────────────────────────────────────────────────────

    return (
        <div className={guidedFullScreen ? "fixed inset-0 z-[60] overflow-y-auto overscroll-contain bg-[var(--bg-body)] py-4 sm:py-8" : "min-h-screen py-6 sm:py-12"}>
            <div className="container mx-auto px-5 max-w-3xl">
                <LoginModal />
                <RetailConversionModal />
                <HpiPaymentModal />
                <PendingReviewModal open={!!pendingReview} listingTitle={pendingReview?.title} onContinue={() => pendingReview?.onContinue()} />

                {/* Wizard actions: optional full-screen, distraction-free mode.
                    Both modes use the exact same form and draft state. */}
                <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
                    <Button variant="ghost" className="text-[var(--text-muted)] hover:text-[var(--text-primary)] group px-2"
                        onClick={() => {
                            if (currentStep > 1) {
                                handleBack()
                            } else {
                                setSellingMethod(null)
                            }
                        }}
                    >
                        <ArrowLeft className="mr-2 h-4 w-4 group-hover:-translate-x-1 transition-transform" />
                        {currentStep > 1 ? "Previous Step" : "Exit"}
                    </Button>

                    {!editId && (
                        <Button
                            type="button"
                            variant="outline"
                            onClick={handleStartFresh}
                            className="border-primary/40 text-primary hover:bg-primary/10 hover:text-primary px-3 sm:px-4"
                        >
                            <RotateCcw className="mr-2 h-4 w-4" />
                            Start Fresh
                        </Button>
                    )}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                    <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
                        {guidedFullScreen
                            ? "Guided application is on. We'll explain what to enter and why."
                            : "Website view is on. Your listing progress and answers are unchanged."}
                    </p>
                    <Button type="button" variant="outline" aria-pressed={guidedFullScreen}
                        onClick={switchWizardView}
                        className="border-primary/40 text-primary hover:text-primary hover:bg-primary/10 min-h-[44px] whitespace-normal">
                        {guidedFullScreen ? "Continue on Website" : "Return to Guided Full-Screen"}
                    </Button>
                </div>
                <div id="listing-wizard-step-header" className="text-center mb-6 sm:mb-10 scroll-mt-20">
                    <h2 className="text-3xl md:text-4xl font-heading font-bold">
                        {formData.listingType === "AUCTION" ? "List for Auction" : "List Your Vehicle"}
                    </h2>
                    <p className="text-[var(--text-muted)] mt-2">Guided listing · Step {currentStep} of {totalSteps} · {WIZARD_STEPS.find(s => s.id === currentStep)?.title}</p>
                </div>

                {/* Progress stepper */}
                <div className="glass-card px-3 sm:px-6 py-3 sm:py-5 mb-5 sm:mb-8 flex justify-between relative overflow-x-auto">
                    {WIZARD_STEPS.map((step) => (
                        <div key={step.id} className={`flex flex-col items-center relative z-10 flex-1 ${currentStep >= step.id ? "text-primary" : "text-[var(--text-muted)]"}`}>
                            <div className={`w-10 h-10 rounded-full flex items-center justify-center mb-1.5 border transition-all ${currentStep >= step.id ? "bg-primary text-white shadow-neon border-primary" : "bg-[var(--bg-input)] border-[var(--border-default)]"}`}>
                                <step.icon size={16} />
                            </div>
                            <span className="text-[9px] md:text-[11px] font-bold uppercase tracking-wide">{step.title}</span>
                        </div>
                    ))}
                    <div className="absolute top-[36px] left-0 w-full h-0.5 bg-[var(--bg-card)] -z-0">
                        <div className="h-full bg-primary transition-all duration-500 shadow-neon" style={{ width: `${(currentStep / totalSteps) * 100}%` }} />
                    </div>
                </div>

                {/* Form card */}
                <div id="listing-wizard-panel" style={{ overflow: "visible" }} className="dealer-glass-card p-4 sm:p-7 md:p-10 relative border-[var(--border-default)]">
                    <div className="absolute top-0 right-0 w-96 h-96 bg-primary/10 rounded-full blur-3xl -z-10 opacity-60" />

                    {/* Always-visible context for both first-time and experienced
                        sellers, without sending their form data to AI. */}
                    <section aria-label="Guidance for this listing step" className="mb-6 rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 sm:p-5 space-y-3">
                        <div className="flex items-center gap-2 text-sky-700 dark:text-sky-300">
                            <Info size={18} aria-hidden="true" />
                            <h3 className="font-bold text-sm sm:text-base">Your guide: {WIZARD_STEPS.find(s => s.id === currentStep)?.title}</h3>
                        </div>
                        <p className="text-sm text-[var(--text-primary)]"><strong>What to do:</strong> {stepGuide.what}</p>
                        <p className="text-sm text-[var(--text-secondary)]"><strong>Why we ask:</strong> {stepGuide.why}</p>
                        <p className="text-xs text-[var(--text-muted)]">{stepGuide.reminder}</p>
                    </section>
                    {damageOrigin === 'fresh' && !damageVersionChosen && <div role="status" className="mb-6 rounded-xl border border-sky-500/30 p-4 text-sm">
                        <p>{damageCapabilitiesError || 'Preparing the vehicle condition form…'}</p>
                        {damageCapabilitiesError && <button type="button" className="mt-2 min-h-[44px] font-bold underline" onClick={() => setDamageCapabilitiesRetry(value => value + 1)}>Retry condition form</button>}
                    </div>}
                    {(damageReadOnlyReason || damageClassificationIssue) && <div role="alert" className="mb-6 rounded-xl border border-amber-500/40 p-4 text-sm">
                        {damageReadOnlyReason || damageClassificationIssue}
                    </div>}
                    {resumeDamageDraftId && <div role="alert" className="mb-6 rounded-xl border border-amber-500/40 p-4 text-sm">
                        <p>Your current form is kept separately from the existing draft.</p>
                        <Link className="mt-2 inline-flex min-h-[44px] items-center font-bold underline" href={`/sell?editId=${encodeURIComponent(resumeDamageDraftId)}`}>Open the saved draft</Link>
                    </div>}
                    {/* ── STEP 1: Identity ──────────────────────────────────────────────── */}
                    {currentStep === 1 && (
                        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4">
                            <h2 className="text-xl font-bold font-heading border-b border-[var(--border-default)] pb-4">Vehicle Details</h2>

                            {/* Vehicle Type Selector */}
                            <div className="space-y-2">
                                <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Vehicle Type *</label>
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                    {(["CAR", "LEISURE", "HGV", "MOTORCYCLE"] as const).map((vt) => {
                                        const labels: Record<string, string> = { CAR: "Car", LEISURE: "Caravan / Campervan / Motorhome", HGV: "HGV / Commercial", MOTORCYCLE: "Motorcycle" }
                                        const active = vt === 'LEISURE' ? isLeisure : formData.vehicleType === vt && !isLeisure
                                        return (
                                            <button key={vt} type="button"
                                                onClick={() => {
                                                    if (vt === 'LEISURE') { chooseBodyType('CARAVAN'); return }
                                                    const allowed = getBodyTypeKeysForVehicleType(vt)
                                                    const nextBody = !isLeisure && formData.bodyType && allowed.includes(formData.bodyType) ? formData.bodyType : ''
                                                    if (!canChangeDamageClassification(vt, nextBody)) return
                                                    setFormData(prev => {
                                                    const allowedBodyTypes = getBodyTypeKeysForVehicleType(vt)
                                                    const bodyType = !isLeisure && prev.bodyType && allowedBodyTypes.includes(prev.bodyType)
                                                        ? prev.bodyType
                                                        : ""
                                                    return { ...prev, vehicleType: vt, bodyType }
                                                })}}
                                                className={`flex-1 py-3 px-2 sm:px-3 rounded-xl border text-xs sm:text-sm font-bold transition-all flex items-center justify-center text-center ${active ? "border-primary bg-primary/10 text-primary shadow-[0_0_15px_rgba(237,28,36,0.2)]" : "border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-primary/30"}`}
                                            >
                                                <span className="whitespace-normal break-words leading-tight">{labels[vt]}</span>
                                            </button>
                                        )
                                    })}
                                </div>
                            </div>

                            {isLeisure && <div className="space-y-3" aria-label="Leisure vehicle shape">
                                <div className="grid grid-cols-2 gap-3">
                                    {(['CARAVAN', 'CAMPERVAN', 'MOTORHOME'] as const).map(body => <button key={body} type="button"
                                        aria-pressed={formData.bodyType === body} onClick={() => chooseBodyType(body)}
                                        className={`rounded-xl border p-3 font-bold ${formData.bodyType === body ? 'border-primary text-primary bg-primary/10' : 'border-[var(--border-default)]'}`}>
                                        {body === 'CARAVAN' ? 'Caravan (towable)' : body === 'CAMPERVAN' ? 'Campervan (van conversion)' : 'Motorhome (motorised)'}
                                    </button>)}
                                </div>
                                <p className="text-sm text-[var(--text-secondary)]">{isCaravan ? 'Manual caravan listing. No registration, VIN or CRiS number is required. Add your photos and your own price.' : 'Enter the campervan or motorhome registration and motor-vehicle details, add photos and set your own price.'}</p>
                            </div>}

                            {!isCaravan && (
                            <div className="space-y-2">
                                <label htmlFor="listing-required-registration" className="text-sm font-bold uppercase text-[var(--text-muted)]">Registration (VRM) *</label>
                                <div className="flex flex-col sm:flex-row gap-3">
                                    <Input id="listing-required-registration" placeholder="e.g. AB12 CDE" value={formData.vrm}
                                        onChange={(e) => {
                                            const nextVrm = e.target.value.toUpperCase()
                                            if ((editId || draftListingId || damageRecords.length || damageEntryPending || damageServerBinding)
                                                && normalizeVehicleRegistration(nextVrm) !== normalizeVehicleRegistration(formData.vrm)) {
                                                alert('This form already has a saved vehicle or damage report. Use Start fresh to list a different registration.')
                                                return
                                            }
                                            lookupRequestRef.current += 1
                                            // The obsolete request's finally block cannot release loading.
                                            setDvlaLoading(false)
                                            setFormData(prev => ({
                                                ...prev, vrm: nextVrm,
                                                ...registrationLookupReset(prev.vrm, nextVrm, prev.bodyType),
                                            }))
                                            setManualMakeEntry(false); setManualModelEntry(false); setManualVariantEntry(false)
                                            setDvlaSuccess(false); setMotFeedback(null)
                                            setDvlaError(null)
                                        }}
                                        className={`${inputCls} uppercase font-mono tracking-widest text-lg h-14 flex-1 ${hasAttemptedNext && !formData.vrm ? 'border-red-500' : 'border-primary/20 focus:border-primary'}`} />
                                    <Button type="button" disabled={!formData.vrm || dvlaLoading}
                                        className="bg-primary hover:bg-primary/90 text-white font-bold px-8 h-14 uppercase tracking-widest gap-2 shadow-neon transition-transform active:scale-95 w-full sm:w-auto"
                                        onClick={async () => {
                                            const requestedVrm = normalizeVehicleRegistration(formData.vrm)
                                            const lookupId = ++lookupRequestRef.current
                                            setDvlaLoading(true); setDvlaError(null); setDvlaSuccess(false); setMotFeedback(null)
                                            try {
                                                const r = await dvlaLookup(formData.vrm, false)
                                                if (lookupId !== lookupRequestRef.current) return
                                                // Core vehicle fields — normalize make/model to canonical casing
                                                if (r.make) {
                                                    const canonical = CAR_MAKES.find(m => m.toLowerCase() === r.make!.toLowerCase())
                                                    set("make", canonical ?? r.make)
                                                }
                                                if (r.model) set("model", r.model)
                                                
                                                if (r.primaryColour) set("primaryColour", r.primaryColour)
                                                
                                                if (r.motHistory && r.motHistory.length > 0) {
                                                    // Historical MOT mileage is evidence, not the
                                                    // seller's current odometer. Preserve the
                                                    // mileage they entered for the public advert.
                                                    set("motHistory", normalizeMotHistorySnapshot(r.motHistory))
                                                }
                                                
                                                if (r.colour || r.primaryColour) set("color", r.colour || r.primaryColour || "")
                                                if (r.officialVehicleData) set("officialVehicleData", r.officialVehicleData)
                                                if (r.year) set("year", String(r.year))
                                                if (r.engineSize) set("engineSize", String(r.engineSize))
                                                if (r.fuelType) {
                                                    const fuelTypeMap: Record<string, string> = {
                                                        'PETROL': 'PETROL', 'DIESEL': 'DIESEL',
                                                        'ELECTRICITY': 'ELECTRIC', 'ELECTRIC': 'ELECTRIC',
                                                        'HYBRID': 'HYBRID', 'PLUGIN_HYBRID': 'PLUGIN_HYBRID',
                                                        'PLUGIN HYBRID': 'PLUGIN_HYBRID', 'PLUG-IN HYBRID': 'PLUGIN_HYBRID',
                                                        'LPG': 'LPG', 'GAS': 'NATURAL_GAS',
                                                        'HYDROGEN': 'HYDROGEN_CELL', 'HYDROGEN_CELL': 'HYDROGEN_CELL',
                                                        'BI_FUEL': 'BI_FUEL', 'BI-FUEL': 'BI_FUEL',
                                                        'NATURAL_GAS': 'NATURAL_GAS', 'NATURAL GAS': 'NATURAL_GAS',
                                                        'PETROL_HYBRID': 'PETROL_HYBRID', 'DIESEL_HYBRID': 'DIESEL_HYBRID',
                                                        'PETROL_PLUGIN_HYBRID': 'PETROL_PLUGIN_HYBRID', 'DIESEL_PLUGIN_HYBRID': 'DIESEL_PLUGIN_HYBRID',
                                                        'UNLISTED': 'UNLISTED',
                                                    }
                                                    const mappedFuel = fuelTypeMap[r.fuelType.toUpperCase()]
                                                    if (mappedFuel) set("fuelType", mappedFuel)
                                                }
                                                // Lookup suggestions never replace the seller's valid selection.
                                                if (r.transmission || r.bodyType) {
                                                    setFormData(prev => {
                                                        if (normalizeVehicleRegistration(prev.vrm) !== requestedVrm) return prev
                                                        const specs = resolveSellerVehicleSpecs(
                                                            prev,
                                                            { vrm: requestedVrm, transmission: r.transmission, bodyType: r.bodyType },
                                                            getBodyTypeKeysForVehicleType(prev.vehicleType),
                                                        )
                                                        return { ...prev, ...specs }
                                                    })
                                                }

                                                if (r.variant) set("variant", r.variant)
                                                if (r.driveType && ["FWD", "RWD", "AWD", "4WD"].includes(r.driveType)) {
                                                    set("driveType", r.driveType)
                                                }
                                                if (r.doors != null) set("doors", String(r.doors))
                                                if (r.seats != null) set("seats", String(r.seats))
                                                if (r.bhp != null) set("bhp", String(r.bhp))
                                                if (r.euroStandard) set("euroStandard", r.euroStandard as EuroStandardValue)
                                                if (r.co2Emissions != null) set("co2Emissions", String(r.co2Emissions))
                                                // DVLA extended fields
                                                if (r.motStatus) set("motStatus", r.motStatus)
                                                if (r.taxStatus) set("taxStatus", r.taxStatus)
                                                if (r.motExpiryDate) set("motExpiryDate", r.motExpiryDate)
                                                if (r.taxDueDate) set("taxDueDate", r.taxDueDate)
                                                if (r.markedForExport !== undefined) set("markedForExport", r.markedForExport)
                                                if (r.monthOfFirstRegistration) set("monthOfFirstRegistration", r.monthOfFirstRegistration)
                                                if (r.wheelplan) set("wheelplan", r.wheelplan)
                                                if (r.typeApproval) set("typeApproval", r.typeApproval)
                                                if (r.firstUsedDate) set("firstUsedDate", r.firstUsedDate)
                                                if (r.dateOfLastV5CIssued) set("dateOfLastV5CIssued", r.dateOfLastV5CIssued)
                                                // Auto-infer ULEZ compliance from fuel type + euro standard
                                                const ft = (r.fuelType || "").toUpperCase()
                                                const es = (r.euroStandard || "").toUpperCase()
                                                if (ft === "ELECTRIC" || ft === "PLUGIN_HYBRID") {
                                                    set("ulezCompliant", true)
                                                } else if (es.includes("EURO_6") || es === "EURO_6D") {
                                                    set("ulezCompliant", true)
                                                } else if (ft === "PETROL" && es === "EURO_4") {
                                                    set("ulezCompliant", true)
                                                } else if (es) {
                                                    set("ulezCompliant", false)
                                                }
                                                setMotFeedback(motLookupMessage(r))
                                                setDvlaSuccess(true)
                                                // Follow-up, consented live-web specification research
                                                // is optional. Do not hold the Analyze DVLA spinner,
                                                // block completion, or overwrite manual seller choices.
                                                if (hasAiSharingConsent()) {
                                                    void dvlaEnrich(requestedVrm).then(suggestion => {
                                                        if (lookupId !== lookupRequestRef.current) return
                                                        setFormData(prev => {
                                                            if (normalizeVehicleRegistration(prev.vrm) !== requestedVrm) return prev
                                                            const specs = resolveSellerVehicleSpecs(
                                                                prev,
                                                                { vrm: requestedVrm, transmission: suggestion.transmission, bodyType: suggestion.bodyType },
                                                                getBodyTypeKeysForVehicleType(prev.vehicleType),
                                                            )
                                                            return {
                                                                ...prev,
                                                                ...specs,
                                                                variant: prev.variant || suggestion.variant || "",
                                                                driveType: prev.driveType || suggestion.driveType || "",
                                                                doors: prev.doors || (suggestion.doors != null ? String(suggestion.doors) : ""),
                                                                seats: prev.seats || (suggestion.seats != null ? String(suggestion.seats) : ""),
                                                                bhp: prev.bhp || (suggestion.bhp != null ? String(suggestion.bhp) : ""),
                                                            }
                                                        })
                                                    }).catch(() => {
                                                        // Optional enrichment is best-effort. Core
                                                        // DVLA success must remain visible.
                                                    })
                                                }
                                                // Vehicle lookup is distinct from valuation. The actual
                                                // valuation_requested event fires only after the valuation
                                                // endpoint returns successfully (see valuation effect above).
                                                trackEvent('vehicle_lookup_completed', {
                                                    listing_type: listingTypeLabel(formData.listingType),
                                                    registration: formData.vrm.replace(/\s/g, "").toUpperCase() || undefined,
                                                    mileage: Number(formData.mileage) || undefined,
                                                    make: r.make || undefined,
                                                    model: r.model || undefined,
                                                    year: r.year || undefined,
                                                    fuel_type: r.fuelType || undefined,
                                                })
                                            } catch (err: any) {
                                                if (lookupId !== lookupRequestRef.current) return
                                                setDvlaError(err.message || "Lookup failed")
                                                trackEvent('vehicle_lookup_failed', {
                                                    listing_type: listingTypeLabel(formData.listingType),
                                                    registration: formData.vrm.replace(/\s/g, "").toUpperCase() || undefined,
                                                    mileage: Number(formData.mileage) || undefined,
                                                    reason: err?.message || 'lookup_failed',
                                                })
                                            } finally {
                                                if (lookupId === lookupRequestRef.current) setDvlaLoading(false)
                                            }
                                        }}
                                    >
                                        {dvlaLoading ? <Loader2 size={18} className="animate-spin" /> : <Search size={18} />}
                                        Analyze DVLA
                                    </Button>
                                </div>
                                <p className="text-xs text-[var(--text-secondary)]">UK number plate — click Analyze DVLA to auto-fill vehicle details.</p>
                                {dvlaSuccess && <p className="text-xs text-emerald-400 flex items-center gap-1"><BadgeCheck size={12} /> DVLA vehicle details loaded. Review and edit below.</p>}
                                {(dvlaSuccess || motFeedback) && <p role="status" className="text-sm text-[var(--text-secondary)]">{motFeedback ?? motLookupMessage({ motHistory: formData.motHistory })}</p>}
                                {dvlaError && <p className="text-xs text-red-400">{dvlaError}</p>}
                            </div>
                            )}

                            {/* Registration & Compliance Details: motor vehicles only */}
                            {!isCaravan && (
                            <div className="mt-8">
                                <h3 className="text-xl font-bold font-heading border-b border-[var(--border-default)] pb-4 flex items-center gap-2">
                                    <Shield size={20} className="text-blue-400" />
                                    Registration & Compliance
                                </h3>
                                <p className="text-xs text-[var(--text-muted)] mt-2 mb-6">
                                    These fields are auto-filled from the DVLA and MOT databases, but can be manually adjusted.
                                </p>
                                
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                                    {/* Last V5C Issued */}
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Last V5C Issued</label>
                                        <Input type="date" min="1972-01-01" max={new Date().toISOString().split('T')[0]} value={formData.dateOfLastV5CIssued} onChange={(e) => set("dateOfLastV5CIssued", e.target.value)} className={inputCls} />
                                    </div>
                                    {/* MOT Status */}
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold uppercase text-[var(--text-muted)]">MOT Status</label>
                                        <Input placeholder="e.g. Valid" value={formData.motStatus} onChange={(e) => set("motStatus", e.target.value)} className={inputCls} />
                                    </div>
                                    {/* MOT Expiry */}
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold uppercase text-[var(--text-muted)]">MOT Expiry Date</label>
                                        <Input type="date" min="1972-01-01" max="2100-12-31" value={formData.motExpiryDate} onChange={(e) => set("motExpiryDate", e.target.value)} className={inputCls} />
                                    </div>
                                    {/* Tax Status */}
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Tax Status</label>
                                        <Input placeholder="e.g. Taxed" value={formData.taxStatus} onChange={(e) => set("taxStatus", e.target.value)} className={inputCls} />
                                    </div>
                                    {/* Tax Due Date */}
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Tax Due Date</label>
                                        <Input type="date" min="1972-01-01" max="2100-12-31" value={formData.taxDueDate} onChange={(e) => set("taxDueDate", e.target.value)} className={inputCls} />
                                    </div>
                                    {/* Type Approval */}
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Type Approval</label>
                                        <Input placeholder="e.g. M1" value={formData.typeApproval} onChange={(e) => set("typeApproval", e.target.value)} className={inputCls} />
                                    </div>
                                    {/* Wheelplan */}
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Wheelplan</label>
                                        <Input placeholder="e.g. 2 AXLE RIGID BODY" value={formData.wheelplan} onChange={(e) => set("wheelplan", e.target.value)} className={inputCls} />
                                    </div>
                                </div>
                                {/* MOT History - Read Only List */}
                                {formData.motHistory && formData.motHistory.length > 0 && (
                                    <div className="mt-6 border border-blue-500/20 bg-blue-500/5 rounded-xl p-5">
                                        <h4 className="text-sm font-bold uppercase text-blue-400 mb-3 flex items-center gap-2">
                                            <List size={14} /> MOT History
                                        </h4>
                                        <div className="space-y-2 max-h-48 overflow-y-auto pr-2 scrollbar-hide">
                                            {formData.motHistory.slice(0, 5).map((test: any, idx: number) => (
                                                <div key={idx} className="bg-[var(--bg-input)] rounded-lg p-3 border border-[var(--border-default)]">
                                                    <div className="flex justify-between items-start mb-1">
                                                        <div>
                                                            <p className="text-xs font-bold text-[var(--text-primary)]">{new Date(test.completedDate).toLocaleDateString('en-GB')}</p>
                                                            {test.odometerValue && (
                                                                <p className="text-[10px] text-[var(--text-muted)]">{Number(test.odometerValue).toLocaleString()} {test.odometerUnit}</p>
                                                            )}
                                                        </div>
                                                        <div className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${test.testResult === 'PASSED' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-red-500/20 text-red-400'}`}>
                                                            {test.testResult}
                                                        </div>
                                                    </div>
                                                    
                                                    {test.defects && test.defects.length > 0 && (
                                                        <div className="mt-2 space-y-1">
                                                            {test.defects.map((defect: any, dIdx: number) => (
                                                                <div key={dIdx} className="flex gap-1.5 text-[10px]">
                                                                    <AlertTriangle size={10} className={`mt-0.5 shrink-0 ${defect.type === 'ADVISORY' ? 'text-amber-400' : 'text-red-400'}`} />
                                                                    <span className={defect.type === 'ADVISORY' ? 'text-amber-200/70' : 'text-red-200/70'}>
                                                                        <strong className="uppercase mr-1">{defect.type}:</strong>
                                                                        {defect.text}
                                                                    </span>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            ))}
                                            {formData.motHistory.length > 5 && (
                                                <p className="text-[10px] text-[var(--text-muted)] text-center pt-2 italic">Showing latest 5 records of {formData.motHistory.length}</p>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>
                            )}

                            {/* VIN / CRiS identifier */}
                            <div className="space-y-2">
                                <label htmlFor="listing-required-vin" className="text-sm font-bold uppercase text-[var(--text-muted)] flex items-center gap-1.5">{isCaravan ? 'Caravan VIN / CRiS' : 'VIN'} <span className="text-[var(--text-secondary)] normal-case font-normal text-xs">(optional)</span></label>
                                <Input id="listing-required-vin" placeholder={isCaravan ? "Optional 17-character caravan VIN/CRiS" : "17-character VIN"} value={formData.vin}
                                    disabled={Boolean((editId || draftListingId) && !damageEditLoaded)}
                                    maxLength={17}
                                    onChange={(e) => set("vin", e.target.value.toUpperCase())}
                                    className={`${inputCls} font-mono tracking-wider ${hasAttemptedNext && Boolean(formData.vin.trim()) && !/^[A-HJ-NPR-Z0-9]{17}$/i.test(formData.vin.trim()) ? 'border-red-500' : ''}`} />
                                <p className="text-xs text-[var(--text-secondary)]">{isCaravan ? 'VIN/CRiS information is optional. If provided, enter the full 17 characters; no CRiS verification is implied.' : 'Vehicle Identification Number — increases buyer trust.'}</p>
                            </div>

                            {/* Make / Model / Year */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                                <div className="space-y-2">
                                    <label id="listing-required-make" className="text-sm font-bold uppercase text-[var(--text-muted)]">{isCaravan ? 'Make (optional)' : 'Make *'}</label>
                                    {isCaravan ? (
                                        <Input aria-label="Caravan make" placeholder="e.g. Swift, Bailey, Elddis" value={formData.make} onChange={e => set("make", e.target.value)} className={inputCls} />
                                    ) : (() => {
                                        // Case-insensitive match — DVLA returns uppercase (e.g. "TOYOTA")
                                        const matchedMake = CAR_MAKES.find(m => m.toLowerCase() === formData.make.trim().toLowerCase())
                                        const isCustomMake = manualMakeEntry || (formData.make.trim() !== "" && !matchedMake)
                                        const selectValue = matchedMake ?? (isCustomMake ? "__other__" : "")
                                        return (
                                            <>
                                                <select aria-label="Make"
                                                    value={selectValue}
                                                    onChange={(e) => {
                                                        if (e.target.value === "__other__") {
                                                            setManualMakeEntry(true); setManualModelEntry(false); setManualVariantEntry(false)
                                                            set("make", ""); set("model", ""); set("variant", "")
                                                        } else {
                                                            // Store canonical casing from CAR_MAKES
                                                            setManualMakeEntry(false); setManualModelEntry(false); setManualVariantEntry(false)
                                                            set("make", e.target.value); set("model", ""); set("variant", "")
                                                        }
                                                    }}
                                                    className="w-full h-10 rounded-md border bg-[var(--bg-input)] px-3 text-base md:text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary border-[var(--border-default)]"
                                                >
                                                    <option value="">Select make</option>
                                                    {CAR_MAKES.map(m => <option key={m} value={m}>{m}</option>)}
                                                    <option value="__other__">Other (type below)</option>
                                                </select>
                                                {isCustomMake && (
                                                    <Input placeholder="e.g. BMW" value={formData.make}
                                                        onChange={(e) => {
                                                            setManualModelEntry(false); setManualVariantEntry(false)
                                                            set("make", e.target.value); set("model", ""); set("variant", "")
                                                        }} className={inputCls} />
                                                )}
                                            </>
                                        )
                                    })()}
                                </div>
                                <div className="space-y-2">
                                    <label id="listing-required-model" className="text-sm font-bold uppercase text-[var(--text-muted)]">{isCaravan ? 'Model (optional)' : 'Model *'}</label>
                                    {isCaravan ? (
                                        <Input aria-label="Caravan model" placeholder="e.g. Sprite, Pegasus, Avante" value={formData.model} onChange={e => set("model", e.target.value)} className={inputCls} />
                                    ) : (() => {
                                        // getModelsForMake is already case-insensitive
                                        const models = getModelsForMake(formData.make)
                                        if (models.length === 0) {
                                            const modelMissing = hasAttemptedNext && !formData.model
                                            return (
                                                <>
                                                    <Input placeholder="e.g. M4 Competition" value={formData.model}
                                                        onChange={(e) => {
                                                            setManualVariantEntry(false)
                                                            set("model", e.target.value); set("variant", "")
                                                        }} className={`${inputCls} ${modelMissing ? 'border-red-500' : ''}`} />
                                                    {modelMissing && <p className="text-xs text-red-400">Model is required.</p>}
                                                </>
                                            )
                                        }
                                        const matchedModel = models.find(m => m.toLowerCase() === formData.model.trim().toLowerCase())
                                        const isCustomModel = manualModelEntry || (formData.model.trim() !== "" && !matchedModel)
                                        const selectValue = matchedModel ?? (isCustomModel ? "__other__" : "")
                                        const modelMissing = hasAttemptedNext && !formData.model
                                        return (
                                            <>
                                                <select aria-label="Model"
                                                    value={selectValue}
                                                    onChange={(e) => {
                                                        if (e.target.value === "__other__") {
                                                            setManualModelEntry(true); setManualVariantEntry(false)
                                                            set("model", ""); set("variant", "")
                                                        } else {
                                                            setManualModelEntry(false); setManualVariantEntry(false)
                                                            set("model", e.target.value); set("variant", "")
                                                        }
                                                    }}
                                                    className={`w-full h-10 rounded-md border bg-[var(--bg-input)] px-3 text-base md:text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary ${modelMissing ? 'border-red-500' : 'border-[var(--border-default)]'}`}
                                                >
                                                    <option value="">Select model</option>
                                                    {models.map(m => <option key={m} value={m}>{m}</option>)}
                                                    <option value="__other__">Other (type below)</option>
                                                </select>
                                                {isCustomModel && (
                                                    <Input placeholder="e.g. M4 Competition" value={formData.model}
                                                        onChange={(e) => {
                                                            setManualVariantEntry(false)
                                                            set("model", e.target.value); set("variant", "")
                                                        }} className={`${inputCls} ${modelMissing ? 'border-red-500' : ''}`} />
                                                )}
                                                {modelMissing && <p className="text-xs text-red-400">Model is required.</p>}
                                            </>
                                        )
                                    })()}
                                </div>
                                <div className="space-y-2">
                                    <label className="text-sm font-bold uppercase text-[var(--text-muted)]">{isCaravan ? 'Year (optional)' : 'Year *'}</label>
                                    <Input aria-label="Year" id="listing-required-year" type="number" placeholder="2023" value={formData.year} onChange={(e) => set("year", e.target.value)} className={inputCls} />
                                </div>
                            </div>

                            {/* ── Model & Variant ───────────────────────────────────────── */}
                            <div className="border border-[var(--border-default)] bg-[var(--bg-input)] rounded-xl p-5 space-y-4">
                                <h3 className="text-sm font-bold uppercase text-[var(--text-muted)] tracking-wider flex items-center gap-2">
                                    <Car size={14} /> Model Details
                                </h3>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                    {/* Variant/Trim */}
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Variant / Trim</label>
                                        {(() => {
                                            const knownVariants = getVariantsForModel(formData.make, formData.model)
                                            if (knownVariants.length === 0) {
                                                return (
                                                    <Input placeholder="e.g. M Sport, GT Line, S-Line" value={formData.variant}
                                                        onChange={(e) => set("variant", e.target.value)} className={inputCls} />
                                                )
                                            }
                                            const matchedVariant = knownVariants.find(v => v.toLowerCase() === formData.variant.trim().toLowerCase())
                                            const isCustom = manualVariantEntry || (formData.variant.trim() !== "" && !matchedVariant)
                                            const selectValue = matchedVariant ?? (isCustom ? "__other__" : "")
                                            return (
                                                <>
                                                    <select aria-label="Variant / Trim"
                                                        value={selectValue}
                                                        onChange={(e) => {
                                                            if (e.target.value === "__other__") { setManualVariantEntry(true); set("variant", "") }
                                                            else { setManualVariantEntry(false); set("variant", e.target.value) }
                                                        }}
                                                        className="w-full h-10 rounded-md border bg-[var(--bg-input)] px-3 text-base md:text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary border-[var(--border-default)]"
                                                    >
                                                        <option value="">Select variant / trim</option>
                                                        {knownVariants.map(v => <option key={v} value={v}>{v}</option>)}
                                                        <option value="__other__">Other (type below)</option>
                                                    </select>
                                                    {isCustom && (
                                                        <Input placeholder="Type your variant / trim" value={formData.variant}
                                                            onChange={(e) => set("variant", e.target.value)} className={inputCls} />
                                                    )}
                                                </>
                                            )
                                        })()}
                                    </div>
                                    {/* Drive Type */}
                                    {!isCaravan && <div className="space-y-2">
                                        <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Drive Type</label>
                                        <div className="grid grid-cols-4 gap-2">
                                            {(["FWD", "RWD", "AWD", "4WD"] as const).map((dt) => (
                                                <button key={dt} type="button"
                                                    onClick={() => set("driveType", formData.driveType === dt ? "" : dt)}
                                                    className={`py-2 rounded-lg border text-xs font-bold transition-all ${formData.driveType === dt ? "border-primary bg-primary/10 text-primary" : "border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-primary/30"}`}
                                                >{dt}</button>
                                            ))}
                                        </div>
                                    </div>}
                                    {/* Vehicle Condition */}
                                    <div id="vehicle-condition-field" className={`space-y-2 md:col-span-2 rounded-xl p-3 border ${hasAttemptedNext && !isCaravan && !formData.condition ? 'border-red-500/70 bg-red-500/5' : 'border-transparent'}`}>
                                        <label className="text-sm font-bold uppercase text-[var(--text-muted)]">{isCaravan ? 'Caravan Condition (optional)' : 'Vehicle Condition *'}</label>
                                        <p className="text-xs text-[var(--text-secondary)]">{isLeisure ? 'Describe any wear, damage or defects you know about and show them in your photographs.' : 'Describe the general condition. Exterior Grade 1–5 is calculated separately from the damage map and can be searched by buyers.'}</p>
                                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                                            {([
                                                { value: "EXCELLENT", label: "Excellent", help: "Very clean, minimal wear" },
                                                { value: "GOOD", label: "Good", help: "Normal age-related wear" },
                                                { value: "FAIR", label: "Fair", help: "Noticeable wear or defects" },
                                                { value: "POOR", label: "Poor", help: "Significant faults or damage" },
                                            ] as const).map((opt) => {
                                                const active = formData.condition === opt.value
                                                return (
                                                    <button
                                                        key={opt.value}
                                                        type="button"
                                                        onClick={() => set("condition", opt.value)}
                                                        className={`p-3 rounded-xl border text-left transition-all ${active
                                                            ? "border-primary bg-primary/10 text-primary"
                                                            : "border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-primary/30"
                                                        }`}
                                                    >
                                                        <span className="block text-sm font-bold">{opt.label}</span>
                                                        <span className="block text-[10px] leading-snug mt-0.5 opacity-75">{opt.help}</span>
                                                    </button>
                                                )
                                            })}
                                        </div>
                                        {hasAttemptedNext && !isCaravan && !formData.condition && (
                                            <p className="text-xs text-red-400 font-medium">Vehicle condition is required.</p>
                                        )}
                                    </div>

                                    {/* Service History */}
                                    <div id="listing-required-service-history" role="group" aria-labelledby="listing-service-history-label"
                                        aria-invalid={hasAttemptedNext && !isCaravan && !formData.serviceHistory.trim()}
                                        aria-describedby={hasAttemptedNext && !isCaravan && !formData.serviceHistory.trim() ? "listing-service-history-error" : undefined}
                                        className={`space-y-2 md:col-span-2 scroll-mt-28 rounded-xl p-3 border ${hasAttemptedNext && !isCaravan && !formData.serviceHistory.trim() ? 'border-red-500/70 bg-red-500/5' : 'border-transparent'}`}>
                                        <label id="listing-service-history-label" className="text-sm font-bold uppercase text-[var(--text-muted)]">Service History {!isCaravan && <span className="text-red-500">*</span>}</label>
                                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                                            {(["Full Main Dealer", "Full Independent", "Partial", "None"] as const).map((sh) => (
                                                <button key={sh} type="button"
                                                    aria-pressed={formData.serviceHistory === sh}
                                                    onClick={() => set("serviceHistory", sh)}
                                                    className={`py-2.5 px-2 rounded-lg border text-xs font-semibold transition-all text-center ${formData.serviceHistory === sh ? "border-primary bg-primary/10 text-primary" : "border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-primary/30"}`}
                                                >{sh}</button>
                                            ))}
                                        </div>
                                        <p className="text-xs text-[var(--text-secondary)]">Choose the history supported by your service book or invoices. Select None if there is no service history.</p>
                                        {hasAttemptedNext && !isCaravan && !formData.serviceHistory.trim() && (
                                            <p id="listing-service-history-error" role="alert" className="text-xs text-red-400 font-medium">Please select the vehicle’s service history to continue.</p>
                                        )}
                                    </div>
                                    <SellerFaultDeclaration caravan={isCaravan} kind="mechanical" value={formData.mechanicalIssues}
                                        optional={isCaravan} onChange={value => set("mechanicalIssues", value)} attempted={!isCaravan && hasAttemptedNext} inputClassName={inputCls} />
                                    <SellerFaultDeclaration caravan={isCaravan} kind="electrical" value={formData.electricalIssues}
                                        optional={isCaravan} onChange={value => set("electricalIssues", value)} attempted={!isCaravan && hasAttemptedNext} inputClassName={inputCls} />

                                    {/* Number of Keys */}
                                    <div id="listing-required-keys" role="group" aria-labelledby="listing-keys-label"
                                        aria-invalid={hasAttemptedNext && !isCaravan && !formData.numberOfKeys.trim()}
                                        aria-describedby={hasAttemptedNext && !isCaravan && !formData.numberOfKeys.trim() ? "listing-keys-error" : undefined}
                                        className={`space-y-2 scroll-mt-28 rounded-xl p-3 border ${hasAttemptedNext && !isCaravan && !formData.numberOfKeys.trim() ? 'border-red-500/70 bg-red-500/5' : 'border-transparent'}`}>
                                        <label id="listing-keys-label" className="text-sm font-bold uppercase text-[var(--text-muted)]">Number of Keys {!isCaravan && <span className="text-red-500">*</span>}</label>
                                        <div className="flex gap-2">
                                            {(["0", "1", "2", "3"] as const).map((k) => (
                                                <button key={k} type="button"
                                                    aria-pressed={formData.numberOfKeys === k}
                                                    onClick={() => set("numberOfKeys", k)}
                                                    className={`flex-1 py-2.5 rounded-lg border text-sm font-bold transition-all ${formData.numberOfKeys === k ? "border-primary bg-primary/10 text-primary" : "border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-primary/30"}`}
                                                >{k} {k === "3" ? "+" : ""} {parseInt(k) === 1 ? "Key" : "Keys"}</button>
                                            ))}
                                        </div>
                                        <p className="text-xs text-[var(--text-secondary)]">Confirm the keys included with the vehicle. Select 0 if there are no keys.</p>
                                        {hasAttemptedNext && !isCaravan && !formData.numberOfKeys.trim() && (
                                            <p id="listing-keys-error" role="alert" className="text-xs text-red-400 font-medium">Please select the number of keys to continue.</p>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {/* ── Performance & Economy ─────────────────────────────────── */}
                            {!isCaravan && <details className="border border-[var(--border-default)] bg-[var(--bg-input)] rounded-xl p-5">
                                <summary className="min-h-[44px] cursor-pointer text-sm font-bold text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-4">
                                    Performance &amp; economy (optional)
                                    <span className="block mt-1 text-xs font-normal text-[var(--text-secondary)]">Add figures from your handbook, or skip this section.</span>
                                </summary>
                                <div className="mt-4 space-y-4">
                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-5">
                                        {/* 0-60 */}
                                        <div className="space-y-2">
                                            <label className="text-sm font-bold uppercase text-[var(--text-muted)]">0–60 mph (secs)</label>
                                            <Input type="number" step="0.1" placeholder="e.g. 4.5" value={formData.zeroTo60Mph}
                                                onChange={(e) => set("zeroTo60Mph", e.target.value)} className={inputCls} />
                                        </div>
                                        {/* Top Speed */}
                                        <div className="space-y-2">
                                            <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Top Speed (mph)</label>
                                            <Input type="number" placeholder="e.g. 155" value={formData.topSpeedMph}
                                                onChange={(e) => set("topSpeedMph", e.target.value)} className={inputCls} />
                                        </div>
                                        {/* Torque */}
                                        <div className="space-y-2">
                                            <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Torque (Nm)</label>
                                            <Input type="number" placeholder="e.g. 400" value={formData.torqueNm}
                                                onChange={(e) => set("torqueNm", e.target.value)} className={inputCls} />
                                        </div>
                                        {/* Combined MPG */}
                                        <div className="space-y-2">
                                            <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Combined MPG</label>
                                            <Input type="number" step="0.1" placeholder="e.g. 38.2" value={formData.combinedMpg}
                                                onChange={(e) => set("combinedMpg", e.target.value)} className={inputCls} />
                                        </div>
                                        {/* Extra Urban MPG */}
                                        <div className="space-y-2">
                                            <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Extra Urban MPG</label>
                                            <Input type="number" step="0.1" placeholder="e.g. 45.6" value={formData.extraUrbanMpg}
                                                onChange={(e) => set("extraUrbanMpg", e.target.value)} className={inputCls} />
                                        </div>
                                    </div>
                                    <p className="text-[10px] text-[var(--text-secondary)]">All performance figures are optional — check your vehicle handbook or manufacturer spec sheet.</p>
                                </div>
                            </details>}

                            {/* Body Type — cars and HGVs use separate valid choices; motorcycles have no body-type requirement. */}
                            {formData.vehicleType !== 'MOTORCYCLE' && (
                                <div
                                    id="body-type-field"
                                    className={`space-y-3 scroll-mt-28 ${hasAttemptedNext && !normalizeSellerBodyType(formData.bodyType, bodyTypeKeys) ? 'rounded-xl border border-red-500/60 bg-red-500/5 p-3' : ''}`}
                                >
                                    <label className="text-sm font-bold uppercase text-[var(--text-muted)]">
                                        {formData.vehicleType === 'HGV' ? 'HGV Body Type *' : 'Body Type *'}
                                    </label>
                                    <div className={`grid gap-2.5 ${formData.vehicleType === 'HGV' ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-5' : 'grid-cols-3 md:grid-cols-5'}`}>
                                        {bodyTypeKeys.filter(key => isLeisure ? ['CARAVAN', 'CAMPERVAN', 'MOTORHOME'].includes(key) : !['CARAVAN', 'CAMPERVAN', 'MOTORHOME'].includes(key)).map((key) => {
                                            const Icon = BODY_TYPE_ICONS[key]
                                            return (
                                                <button
                                                    key={key}
                                                    type="button"
                                                    aria-pressed={formData.bodyType === key}
                                                    onClick={() => chooseBodyType(key)}
                                                    className={`flex flex-col items-center gap-1.5 p-2.5 rounded-xl border transition-all ${formData.bodyType === key ? "border-primary bg-primary/10 text-primary shadow-[0_0_15px_rgba(237,28,36,0.2)]" : "border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-white/30"}`}
                                                >
                                                    <Icon className="w-10 h-5" />
                                                    <span className="text-[9px] font-bold uppercase tracking-wide text-center">{BODY_TYPE_LABELS[key]}</span>
                                                </button>
                                            )
                                        })}
                                    </div>
                                    {hasAttemptedNext && !normalizeSellerBodyType(formData.bodyType, bodyTypeKeys) && (
                                        <p className="text-xs font-semibold text-red-400" role="alert">
                                            {formData.vehicleType === 'HGV'
                                                ? 'Select the HGV body type to continue.'
                                                : 'Select the body type to continue.'}
                                        </p>
                                    )}
                                </div>
                            )}

                            {/* Location */}
                            <div className="space-y-2">
                                <label className="text-sm font-bold uppercase text-[var(--text-muted)] flex items-center gap-1.5"><MapPin size={13} /> Location *</label>
                                <div className="flex gap-3">
                                    <Input aria-label="Location" id="listing-required-location" placeholder="e.g. London, Manchester" value={formData.location} onChange={(e) => set("location", e.target.value)} className={`${inputCls} flex-1 ${hasAttemptedNext && !formData.location ? 'border-red-500' : ''}`} />
                                    <Button type="button" variant="outline" disabled={geoLoading}
                                        onClick={async () => {
                                            if (!navigator.geolocation) { alert("Geolocation is not supported by your browser."); return }
                                            setGeoLoading(true)
                                            navigator.geolocation.getCurrentPosition(
                                                async (pos) => {
                                                    try {
                                                        const res = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${pos.coords.latitude}&lon=${pos.coords.longitude}&format=json`)
                                                        const data = await res.json()
                                                        const addr = data.address || {}
                                                        const loc = [addr.city || addr.town || addr.village, addr.postcode].filter(Boolean).join(", ")
                                                        if (loc) set("location", loc)
                                                    } catch { /* silently fail */ }
                                                    setGeoLoading(false)
                                                },
                                                () => { alert("Could not get your location."); setGeoLoading(false) },
                                                { timeout: 10000 }
                                            )
                                        }}
                                        className="border-[var(--border-default)] text-[var(--text-muted)] hover:text-[var(--text-primary)] gap-1.5 px-4"
                                    >
                                        {geoLoading ? <Loader2 size={14} className="animate-spin" /> : <LocateFixed size={14} />}
                                        <span className="hidden md:inline">Use my location</span>
                                    </Button>
                                </div>
                                {hasAttemptedNext && !formData.location && (
                                    <p className="text-xs text-red-400">Location is required.</p>
                                )}
                            </div>
                        </div>
                    )}

                    {/* ── STEP 2: Media ─────────────────────────────────────────────────── */}
                    {currentStep === 2 && (
                        <div id="listing-required-photos" className="space-y-8 animate-in fade-in slide-in-from-bottom-4">
                            <div className="space-y-4">
                                <h2 className="text-xl font-bold font-heading border-b border-[var(--border-default)] pb-4">Photos *</h2>
                                <p className="text-sm text-[var(--text-muted)]">{isCaravan ? 'Upload photos manually to show the caravan exterior, interior, equipment and any damage. At least one photo is needed; more photos help buyers.' : 'Upload up to 100 photos. Aim for at least 20 for the best results, and organise them by selecting the relevant category below.'}</p>
                                {/* Photo counter and progress bar — wizard form only */}
                                {(() => {
                                    const photoCount = formData.images.length
                                    const MIN_PHOTOS = isCaravan ? 1 : 10
                                    const MAX_PHOTOS = 100
                                    const isMinMet = photoCount >= MIN_PHOTOS
                                    const progressPct = Math.min((photoCount / MAX_PHOTOS) * 100, 100)
                                    const label = editId
                                        ? `${photoCount}/${MAX_PHOTOS} photos`
                                        : !isMinMet
                                            ? `${photoCount}/${MIN_PHOTOS} photos — ${MIN_PHOTOS - photoCount} more required to publish`
                                            : `${photoCount}/${MAX_PHOTOS} photos — More photos = more buyer trust. Keep going!`
                                    return (
                                        <div className="mb-4">
                                            <div className="flex items-center justify-between mb-1">
                                                <span className={`text-xs font-medium ${isMinMet ? 'text-green-400' : 'text-amber-400'}`}>
                                                    {label}
                                                </span>
                                            </div>
                                            <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden">
                                                <div
                                                    className={`h-full rounded-full transition-all duration-300 ${isMinMet ? 'bg-green-500' : 'bg-amber-500'}`}
                                                    style={{ width: `${progressPct}%` }}
                                                />
                                            </div>
                                        </div>
                                    )
                                })()}
                                <ImageUpload
                                    onImagesChange={(imgs) => set("images", imgs)}
                                    onDamageImageCountChange={setDamageImageCount}
                                    maxImages={100}
                                    existingImages={formData.images}
                                />
                            </div>

                            {(editId || draftListingId) && !damageEditLoaded && (
                                <div role="status" className="rounded-xl border border-amber-500/30 p-4 text-sm">
                                    <p>{editLoading || damageLoading ? 'Loading existing damage information…' : 'Existing damage information is unavailable. Your saved records have not been changed.'}</p>
                                    {!editLoading && !damageLoading && (draftListingId || damageEditTarget?.editId === editId) && (
                                        <button type="button" className="mt-3 underline font-bold" onClick={() => setDamageRetryCount(count => count + 1)}>Retry loading damage</button>
                                    )}
                                    {!editLoading && !damageLoading && !damageEditTarget && <p>Reopen this listing to reload its details.</p>}
                                </div>
                            )}
                            {/* Use photos instead of a car-shaped model for leisure vehicles. */}
                            {isLeisure && damageSchemaKind(formData.damageSchemaVersion) === 'legacy' ? (
                                <p className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-[var(--text-secondary)]">
                                    Photograph every damaged area of your caravan, campervan or motorhome and describe any known faults.
                                </p>
                            ) : (
                            <div className="pt-8 border-t border-[var(--border-default)]">
                                <div className="flex items-center gap-3 mb-6">
                                    <div className="p-2 bg-amber-500/10 rounded-lg border border-amber-500/20">
                                        <AlertTriangle className="text-amber-400 w-5 h-5" />
                                    </div>
                                    <div>
                                        <h3 className="text-lg font-bold">Damage Map</h3>
                                        <p className="text-xs text-[var(--text-muted)] uppercase tracking-widest font-bold">Select damaged areas on your vehicle</p>
                                    </div>
                                </div>
                                {damageVersionChosen && (!(editId || draftListingId) || damageEditLoaded) && (
                                    <>
                                        {!damageReadOnlyReason && !damageClassificationIssue && damageSchemaKind(formData.damageSchemaVersion) !== 'unsupported' && damageRecords.length === 0 && <p className="mb-3 text-sm text-[var(--text-muted)]">No damage recorded. If there is no damage to declare, you can continue without adding a damage entry.</p>}
                                        <VehicleDamageMapper
                                            key={`${user?.id}:${editId || draftListingId || 'new'}:${damageEditorKey}`}
                                            damageSchemaVersion={formData.damageSchemaVersion}
                                            damageModelId={formData.damageModelId}
                                            readOnly={Boolean(damageReadOnlyReason || damageClassificationIssue) || !damageVersionChosen}
                                            bodyType={formData.bodyType || undefined}
                                            existingRecords={damageRecords}
                                            onComplete={(records) => { hasLocalDamageEvidenceRef.current = true; setDamageRecords(records) }}
                                            onPendingChange={setDamageEntryPending}
                                        />
                                    </>
                                )}
                            </div>
                            )}

                            {/* Video Embeds */}
                            <div className="pt-8 border-t border-[var(--border-default)]">
                                <div className="flex items-center gap-3 mb-4">
                                    <div className="p-2 bg-primary/10 rounded-lg border border-primary/20">
                                        <Camera className="text-primary w-5 h-5" />
                                    </div>
                                    <div>
                                        <h3 className="text-lg font-bold">Video Links</h3>
                                        <p className="text-xs text-[var(--text-muted)] uppercase tracking-widest font-bold">YouTube, Instagram, Facebook or X — up to 5</p>
                                    </div>
                                </div>
                                <div className="flex gap-2 mb-3">
                                    <Input
                                        placeholder="Paste a YouTube, Instagram, Facebook or X video URL"
                                        value={videoUrlInput}
                                        onChange={e => { setVideoUrlInput(e.target.value); setVideoUrlError("") }}
                                        className="bg-[var(--bg-card)] border-[var(--border-default)] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] flex-1"
                                    />
                                    <Button
                                        type="button"
                                        variant="outline"
                                        className="border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-white/10 shrink-0"
                                        onClick={() => {
                                            const url = videoUrlInput.trim()
                                            if (!url) return
                                            if (formData.videoUrls.length >= 5) { setVideoUrlError("Maximum 5 video links allowed."); return }
                                            const isValid = /^https?:\/\/(www\.)?(youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.watch|x\.com|twitter\.com)/.test(url)
                                            if (!isValid) { setVideoUrlError("Only YouTube, Instagram, Facebook or X links are accepted."); return }
                                            if (formData.videoUrls.includes(url)) { setVideoUrlError("This URL has already been added."); return }
                                            set("videoUrls", [...formData.videoUrls, url])
                                            setVideoUrlInput("")
                                        }}
                                    >
                                        Add
                                    </Button>
                                </div>
                                {videoUrlError && <p className="text-xs text-red-400 mb-3">{videoUrlError}</p>}
                                {formData.videoUrls.length > 0 && (
                                    <div className="space-y-2">
                                        {formData.videoUrls.map((url, idx) => {
                                            const platform = url.includes('youtube.com') || url.includes('youtu.be') ? 'YouTube'
                                                : url.includes('instagram.com') ? 'Instagram'
                                                : url.includes('facebook.com') || url.includes('fb.watch') ? 'Facebook'
                                                : 'X'
                                            return (
                                                <div key={idx} className="flex items-center gap-3 bg-[var(--bg-card)] border border-[var(--border-default)] rounded-lg px-3 py-2">
                                                    <span className="text-[10px] font-black uppercase tracking-wider text-primary shrink-0">{platform}</span>
                                                    <span className="text-xs text-[var(--text-muted)] truncate flex-1">{url}</span>
                                                    <button
                                                        type="button"
                                                        onClick={() => set("videoUrls", formData.videoUrls.filter((_, i) => i !== idx))}
                                                        className="text-[var(--text-muted)] hover:text-red-400 transition-colors shrink-0"
                                                    >
                                                        <X size={14} />
                                                    </button>
                                                </div>
                                            )
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* ── STEP 1 (continued): Technical Specs ─────────────────────── */}
                    {currentStep === 1 && (
                        <div className="space-y-7">
                            <h2 className="text-xl font-bold font-heading border-b border-[var(--border-default)] pb-4 mt-8">Technical Specs</h2>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                {!isCaravan && (<>
                                {/* Mileage */}
                                <div className="space-y-2">
                                    <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Mileage *</label>
                                    <Input aria-label="Mileage" id="listing-required-mileage" type="number" placeholder="e.g. 45000" value={formData.mileage} onChange={(e) => set("mileage", e.target.value)} className={`${inputCls} ${hasAttemptedNext && !formData.mileage ? 'border-red-500' : ''}`} />
                                </div>

                                {/* Give sellers value guidance immediately after the
                                    minimum valuation inputs are known, not only after
                                    photos and declarations are complete. */}
                                {!isLeisure && <div className="md:col-span-2">
                                    <VehicleValuationCard
                                        valuation={valuation}
                                        loading={valuationLoading}
                                        error={valuationError}
                                        mode={isAuction ? "auction" : "retail"}
                                        compact
                                        onApply={applyValuation}
                                    />
                                </div>}

                                {/* Fuel */}
                                <SelectField label="Fuel Type" required error={hasAttemptedNext && !formData.fuelType} value={formData.fuelType} onChange={(v) => set("fuelType", v)}
                                    options={[
                                        { value: "PETROL", label: "Petrol" },
                                        { value: "DIESEL", label: "Diesel" },
                                        { value: "ELECTRIC", label: "Electric" },
                                        { value: "HYBRID", label: "Hybrid" },
                                        { value: "PETROL_HYBRID", label: "Petrol Hybrid" },
                                        { value: "DIESEL_HYBRID", label: "Diesel Hybrid" },
                                        { value: "PLUGIN_HYBRID", label: "Plug-in Hybrid" },
                                        { value: "PETROL_PLUGIN_HYBRID", label: "Petrol Plug-in Hybrid" },
                                        { value: "DIESEL_PLUGIN_HYBRID", label: "Diesel Plug-in Hybrid" },
                                        { value: "LPG", label: "LPG" },
                                        { value: "BI_FUEL", label: "Bi Fuel" },
                                        { value: "NATURAL_GAS", label: "Natural Gas" },
                                        { value: "HYDROGEN_CELL", label: "Hydrogen" },
                                        { value: "UNLISTED", label: "Unlisted" },
                                    ]}
                                />

                                {/* Transmission */}
                                <SelectField
                                    id="transmission-field"
                                    label="Transmission"
                                    required
                                    error={hasAttemptedNext && !normalizeSellerTransmission(formData.transmission)}
                                    errorMessage="Select the transmission to continue."
                                    value={formData.transmission}
                                    onChange={(v) => set("transmission", v)}
                                    options={[
                                        { value: "MANUAL", label: "Manual" },
                                        { value: "AUTOMATIC", label: "Automatic" },
                                        { value: "SEMI_AUTOMATIC", label: "Semi-Automatic" },
                                        { value: "CVT", label: "CVT" },
                                    ]}
                                />
                                </>)}

                                {/* Colour */}
                                <div className="space-y-2">
                                    <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Colour</label>
                                    <Input placeholder="e.g. Alpine White" value={formData.color} onChange={(e) => set("color", e.target.value)} className={inputCls} />
                                </div>

                                {!isCaravan && (<>
                                {/* Engine */}
                                <div className="space-y-2">
                                    <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Engine Size (cc)</label>
                                    <Input type="number" placeholder="e.g. 2993" value={formData.engineSize} onChange={(e) => set("engineSize", e.target.value)} className={inputCls} />
                                </div>

                                {/* BHP */}
                                <div className="space-y-2">
                                    <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Power (BHP)</label>
                                    <Input type="number" placeholder="e.g. 503" value={formData.bhp} onChange={(e) => set("bhp", e.target.value)} className={inputCls} />
                                </div>

                                </>)}
                                {/* Doors (not for motorcycles) */}
                                {formData.vehicleType !== 'MOTORCYCLE' && (
                                    <div className="space-y-2">
                                        <label htmlFor="listing-required-doors" className="text-sm font-bold uppercase text-[var(--text-muted)]">Doors{!isCaravan && ' *'}</label>
                                        <Input id="listing-required-doors" type="number" required={!isCaravan} step={1} placeholder="e.g. 4" min={2} max={8} value={formData.doors} onChange={(e) => set("doors", e.target.value)}
                                            aria-invalid={doorsInvalid}
                                            aria-describedby={doorsInvalid ? 'listing-doors-error' : undefined}
                                            className={`${inputCls} ${doorsInvalid ? 'border-red-500 ring-1 ring-red-500' : ''}`} />
                                        {doorsInvalid && <p id="listing-doors-error" role="alert" className="text-sm text-red-500">Enter the number of doors (2–8).</p>}
                                    </div>
                                )}

                                {/* Seats (not for motorcycles) */}
                                {formData.vehicleType !== 'MOTORCYCLE' && (
                                    <div className="space-y-2">
                                        <label htmlFor="listing-required-seats" className="text-sm font-bold uppercase text-[var(--text-muted)]">Seats{!isCaravan && ' *'}</label>
                                        <Input id="listing-required-seats" type="number" required={!isCaravan} step={1} placeholder="e.g. 5" min={1} max={20} value={formData.seats} onChange={(e) => set("seats", e.target.value)}
                                            aria-invalid={seatsInvalid}
                                            aria-describedby={seatsInvalid ? 'listing-seats-error' : undefined}
                                            className={`${inputCls} ${seatsInvalid ? 'border-red-500 ring-1 ring-red-500' : ''}`} />
                                        {seatsInvalid && <p id="listing-seats-error" role="alert" className="text-sm text-red-500">Enter the number of seats (1–20).</p>}
                                    </div>
                                )}
                            </div>

                            {/* UK Compliance */}
                            {!isCaravan && <div className="border border-emerald-500/20 bg-emerald-500/5 rounded-xl p-5 space-y-4">
                                <h3 className="text-sm font-bold uppercase text-emerald-400 tracking-wider flex items-center gap-2">
                                    <BadgeCheck size={14} /> UK Compliance
                                </h3>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                    {/* ULEZ */}
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold uppercase text-[var(--text-muted)]">ULEZ / CAZ Compliant?</label>
                                        <div className="flex gap-3">
                                            {(["Yes", "No", "Unknown"] as const).map((opt) => {
                                                const val = opt === "Yes" ? true : opt === "No" ? false : null
                                                const active = formData.ulezCompliant === val
                                                return (
                                                    <button key={opt} type="button"
                                                        onClick={() => set("ulezCompliant", val)}
                                                        className={`flex-1 py-2 rounded-lg border text-sm font-semibold transition-all ${active ? "border-emerald-500 bg-emerald-500/20 text-emerald-300" : "border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-primary/30"}`}
                                                    >
                                                        {opt}
                                                    </button>
                                                )
                                            })}
                                        </div>
                                    </div>

                                    {/* Euro Standard */}
                                    <SelectField label="Euro Standard" value={formData.euroStandard} onChange={(v) => set("euroStandard", v as EuroStandardValue)}
                                        options={[
                                            { value: "EURO_4", label: "Euro 4" },
                                            { value: "EURO_5", label: "Euro 5" },
                                            { value: "EURO_6", label: "Euro 6" },
                                            { value: "EURO_6D", label: "Euro 6d" },
                                        ]}
                                    />

                                    {/* CO2 Emissions */}
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold uppercase text-[var(--text-muted)]">CO₂ Emissions (g/km)</label>
                                        <Input type="number" placeholder="e.g. 142" value={formData.co2Emissions}
                                            onChange={(e) => set("co2Emissions", e.target.value)} className={inputCls} />
                                        <p className="text-xs text-[var(--text-secondary)]">Auto-filled from DVLA when available.</p>
                                    </div>
                                </div>
                            </div>}

                            {/* Features */}
                            <details className="border border-[var(--border-default)] bg-[var(--bg-input)] rounded-xl p-5">
                                <summary className="min-h-[44px] cursor-pointer text-sm font-bold text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-4">
                                    Vehicle features (optional)
                                    <span className="block mt-1 text-xs font-normal text-[var(--text-secondary)]">
                                        {formData.features.length > 0
                                            ? `${formData.features.length} selected — expand to review or change.`
                                            : "Add equipment buyers may search for, or skip this section."}
                                    </span>
                                </summary>
                                <div className="mt-4 space-y-3">
                                    <Input aria-label="Search vehicle features" placeholder="Search equipment, e.g. heated seats, CarPlay…"
                                        value={featureSearch} onChange={e => setFeatureSearch(e.target.value)} className={inputCls} />
                                    <div className="max-h-96 overflow-y-auto rounded-lg border border-[var(--border-default)] p-3 space-y-5">
                                        {Object.entries(VEHICLE_FEATURE_GROUPS).map(([group, choices]) => {
                                            const visible = choices.filter(feature => feature.toLowerCase().includes(featureSearch.trim().toLowerCase()))
                                            if (!visible.length) return null
                                            return <section key={group} aria-label={group} className="space-y-2">
                                                <h4 className="text-xs font-bold uppercase text-[var(--text-muted)]">{group}</h4>
                                                <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                                                    {visible.map(feature => {
                                                        const selected = formData.features.includes(feature)
                                                        return <button key={feature} type="button"
                                                            aria-pressed={selected}
                                                            onClick={() => set("features", selected ? formData.features.filter(f => f !== feature) : [...formData.features, feature])}
                                                            className={`p-3 rounded-lg border text-left transition-all flex items-center justify-between ${selected ? "bg-primary/20 border-primary text-primary" : "bg-[var(--bg-input)] border-[var(--border-default)] text-[var(--text-muted)] hover:border-primary/30"}`}>
                                                            <span className="text-sm font-medium">{feature}</span>
                                                            {selected && <CheckCircle size={14} />}
                                                        </button>
                                                    })}
                                                </div>
                                            </section>
                                        })}
                                    </div>
                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
                                        {/* Custom Features */}
                                        {formData.features.filter(f => !PRESET_FEATURES.includes(f)).map((f, i) => (
                                            <div key={`custom-${i}`}
                                                onClick={() => set("features", formData.features.filter(x => x !== f))}
                                                className="p-3 rounded-lg border cursor-pointer transition-all flex items-center justify-between bg-primary/20 border-primary text-primary"
                                            >
                                                <span className="text-sm font-medium">{f}</span>
                                                <CheckCircle size={14} />
                                            </div>
                                        ))}
                                    </div>
                                    <div className="flex gap-2 mt-2">
                                        <Input
                                            id="custom-feature-input"
                                            placeholder="Add a custom feature (e.g. Dashcam)"
                                            className={inputCls}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    const val = e.currentTarget.value.trim();
                                                    if (val && !formData.features.includes(val)) {
                                                        set("features", [...formData.features, val]);
                                                        e.currentTarget.value = '';
                                                    }
                                                }
                                            }}
                                        />
                                        <Button
                                            type="button"
                                            variant="outline"
                                            onClick={() => {
                                                const input = document.getElementById('custom-feature-input') as HTMLInputElement;
                                                const val = input.value.trim();
                                                if (val && !formData.features.includes(val)) {
                                                    set("features", [...formData.features, val]);
                                                    input.value = '';
                                                }
                                            }}
                                            className="border-[var(--border-default)] text-[var(--text-primary)] hover:border-primary shrink-0"
                                        >
                                            Add
                                        </Button>
                                    </div>
                                </div>
                            </details>

                            {/* Title & Description */}
                            <div className="space-y-2">
                                <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Listing Title *</label>
                                <Input aria-label="Listing Title" id="listing-required-title" placeholder={isCaravan ? "e.g. Four-berth touring caravan" : formData.bodyType === 'CAMPERVAN' ? "e.g. Volkswagen campervan with pop-top roof" : "e.g. BMW M4 Competition 2023"} value={formData.title} onChange={(e) => set("title", e.target.value)} className={`${inputCls} ${hasAttemptedNext && !formData.title ? 'border-red-500' : ''}`} />
                            </div>
                            <div className="space-y-2">
                                <label className="text-sm font-bold uppercase text-[var(--text-muted)]">{isCaravan ? 'Caravan description (optional)' : 'Description *'}</label>
                                <Textarea
                                    aria-label="Description" id="listing-required-description"
                                    placeholder={isCaravan ? "Add dimensions, berths, equipment, service history and any damage you know about..." : "Describe service history, any extras, reason for selling..."}
                                    value={formData.description}
                                    onChange={(e) => set("description", e.target.value)}
                                    rows={5}
                                    className={`${inputCls} resize-none`}
                                />
                                <p className="text-xs text-[var(--text-secondary)]">{formData.description.length} characters · Review all AI-generated text before publishing</p>
                                {/* AI-Assisted Description */}
                                <Button
                                    type="button"
                                    onClick={async () => {
                                        if (!ensureAiSharingConsent()) return
                                        setIsGeneratingDesc(true)
                                        try {
                                            const res = await aiGenerateDescription({
                                                make: formData.make,
                                                model: formData.model,
                                                year: formData.year,
                                                mileage: formData.mileage,
                                                condition: formData.condition,
                                                fuelType: formData.fuelType,
                                                transmission: formData.transmission,
                                                color: formData.color,
                                                features: formData.features,
                                                vrm: formData.vrm,
                                                motStatus: formData.motStatus,
                                                serviceHistory: formData.serviceHistory,
                                                owners: formData.owners,
                                                bodyType: formData.bodyType,
                                                engineSize: formData.engineSize
                                            })
                                            set("description", res.text)
                                        } catch (err) {
                                            console.error("Failed to generate description:", err)
                                            alert("Failed to generate description. Please try again.")
                                        } finally {
                                            setIsGeneratingDesc(false)
                                        }
                                    }}
                                    variant="outline"
                                    data-testid="seller-mazium-description"
                                    aria-busy={isGeneratingDesc}
                                    disabled={isGeneratingDesc || (!formData.make && !formData.model && !formData.year)}
                                    className="mt-2 flex h-auto w-full min-w-0 max-w-full items-start justify-start gap-3 overflow-hidden whitespace-normal break-words rounded-xl border-2 border-indigo-500 bg-indigo-50 p-3 text-left text-indigo-950 shadow-sm transition-colors hover:border-indigo-700 hover:bg-indigo-100 hover:text-indigo-950 focus-visible:ring-indigo-600 dark:border-indigo-400 dark:bg-indigo-950 dark:text-indigo-50 dark:hover:border-indigo-300 dark:hover:bg-indigo-900 dark:hover:text-white sm:items-center sm:p-4 disabled:opacity-100 disabled:cursor-not-allowed disabled:border-slate-500 disabled:bg-slate-100 disabled:text-slate-900 dark:disabled:border-slate-400 dark:disabled:bg-slate-800 dark:disabled:text-slate-100"
                                >
                                    {isGeneratingDesc ? (
                                        <Loader2 size={20} className="mt-0.5 shrink-0 animate-spin text-indigo-700 dark:text-indigo-200 sm:mt-0" aria-hidden="true" />
                                    ) : (
                                        <Sparkles size={20} className="mt-0.5 shrink-0 text-indigo-700 dark:text-indigo-200 sm:mt-0" aria-hidden="true" />
                                    )}
                                    <span className="block min-w-0 flex-1 whitespace-normal break-words [overflow-wrap:anywhere]">
                                        <span className="block text-sm font-extrabold leading-snug text-inherit sm:text-base">
                                            MaziuM description
                                        </span>
                                        <span className="mt-1 block whitespace-normal break-words text-xs font-medium leading-relaxed text-indigo-900 dark:text-indigo-100 disabled:text-inherit [overflow-wrap:anywhere] sm:text-sm">
                                            {isGeneratingDesc
                                                ? "MaziuM is drafting your description..."
                                                : !formData.make && !formData.model && !formData.year
                                                    ? "Add the vehicle make, model or year above to enable MaziuM."
                                                    : "Draft vehicle copy with MaziuM. Dealer profiles add an introduction, location and saved warranty terms where provided."}
                                        </span>
                                    </span>
                                </Button>
                                {(profile?.role === 'DEALER' || isDealerStaff) && (
                                    <div className="mt-3 rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-3 space-y-2 text-xs">
                                        <p className="font-bold text-[var(--text-primary)]">About your dealership</p>
                                        <p className="text-[var(--text-secondary)]">MaziuM uses your saved dealer introduction, general business location and any warranty terms you provided. It skips missing fields and never promises services you have not selected.</p>
                                        {!isDealerStaff
                                            ? <Link href="/profile?section=business" target="_blank" rel="noopener noreferrer" className="font-bold text-primary underline">Add or review your dealer warranty and introduction</Link>
                                            : <p className="text-[var(--text-secondary)]">Ask the dealership owner to update the Business Profile to add sales terms.</p>}
                                    </div>
                                )}
                            </div>




                            {/* Ownership */}
                            <div className="space-y-3">
                                <label className="text-sm font-bold uppercase text-[var(--text-muted)]">{isCaravan ? 'Previous Owners (optional)' : 'Number of Owners *'}</label>
                                <div className="flex flex-wrap gap-2">
                                    {(['1', '2', '3', '4', '5+'] as const).map((opt) => (
                                        <button
                                            key={opt}
                                            type="button"
                                            onClick={() => set('owners', opt)}
                                            className={`px-4 py-2 rounded-lg border text-sm font-medium transition-colors ${
                                                formData.owners === opt
                                                    ? 'bg-blue-600 border-blue-500 text-white'
                                                    : 'border-[var(--border-default)] text-[var(--text-muted)] hover:border-primary/30'
                                            }`}
                                        >
                                            {opt === '5+' ? '5+ Owners' : `${opt} Owner${opt !== '1' ? 's' : ''}`}
                                        </button>
                                    ))}
                                </div>
                                {/* Departed Sale */}
                                <div className="flex items-center gap-3 mt-3">
                                    <input
                                        type="checkbox"
                                        id="isDepartedSale"
                                        checked={formData.isDepartedSale ?? false}
                                        onChange={(e) => {
                                            set('isDepartedSale', e.target.checked)
                                            if (!e.target.checked) {
                                                setDepartedRelSelect('')
                                                setDepartedRelOther('')
                                                set('departedRelationship', '')
                                            }
                                        }}
                                        className="w-4 h-4 rounded border-white/20 bg-[var(--bg-card)] accent-blue-500"
                                    />
                                    <label htmlFor="isDepartedSale" className="text-sm text-[var(--text-secondary)] cursor-pointer">
                                        This is a departed/estate sale
                                    </label>
                                </div>
                                <p className="text-xs text-[var(--text-muted)] mt-1 ml-7">
                                    Buyers will see a Deceased Estate badge on your listing. You may be asked for probate documentation.
                                </p>
                                {formData.isDepartedSale && (
                                    <div className="mt-3 space-y-2">
                                        <SelectField
                                            label="Relationship to owner"
                                            required
                                            error={hasAttemptedNext && !formData.departedRelationship}
                                            value={departedRelSelect}
                                            onChange={handleRelSelectChange}
                                            options={RELATIONSHIP_OPTIONS as unknown as { value: string; label: string }[]}
                                        />
                                        {hasAttemptedNext && !formData.departedRelationship && (
                                            <p className="text-red-400 text-xs mt-1">Please select your relationship to the owner.</p>
                                        )}
                                        {departedRelSelect === 'Other' && (
                                            <input
                                                type="text"
                                                placeholder="Please specify your relationship"
                                                value={departedRelOther}
                                                onChange={(e) => handleRelOtherChange(e.target.value)}
                                                className="mt-2 w-full px-4 py-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] text-[var(--text-primary)] text-sm placeholder:text-[var(--text-muted)] focus:outline-none focus:border-blue-500/50"
                                            />
                                        )}
                                    </div>
                                )}
                            </div>



                            {/* ── Write-Off & Legal Declaration ──────────────── */}
                            <div id="seller-declarations-section" className={`rounded-xl border-2 p-4 sm:p-6 space-y-6 bg-[var(--bg-card)] ${declarationError ? "border-red-500/70" : "border-[var(--border-default)]"}`}>
                                <div className="flex items-start gap-3">
                                    <div className="p-2 bg-amber-500/10 rounded-lg border border-amber-500/30 shrink-0">
                                        <AlertTriangle className="text-amber-700 dark:text-amber-300 w-5 h-5" />
                                    </div>
                                    <div>
                                        <h3 className="text-base font-bold text-[var(--text-primary)] uppercase tracking-wide">Write-Off &amp; Legal Declaration</h3>
                                        <p className="text-xs text-[var(--text-muted)] mt-1">Required by law. False declarations void the listing and may be reported to relevant authorities.</p>
                                    </div>
                                </div>

                                {/* Write-Off Category */}
                                <div className="space-y-3">
                                    <label className="text-sm font-bold uppercase text-[var(--text-secondary)] flex items-center gap-1.5">
                                        Insurance Write-Off Status *
                                        <InfoTooltip text="Cat S/N have been repaired after a write-off and can still be re-registered. Cat A/B are total-loss write-offs (structural or body-salvage) — these cannot be re-registered and are only available when listing via Auction." />
                                    </label>
                                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                                        {([
                                            { value: 'NONE',  label: 'None',  desc: 'Not a write-off',           auctionOnly: false },
                                            { value: 'CAT_S', label: 'Cat S', desc: 'Structural — repaired',      auctionOnly: false },
                                            { value: 'CAT_N', label: 'Cat N', desc: 'Non-structural — repaired',  auctionOnly: false },
                                            { value: 'CAT_A', label: 'Cat A', desc: 'Auction only',               auctionOnly: true  },
                                            { value: 'CAT_B', label: 'Cat B', desc: 'Auction only',               auctionOnly: true  },
                                        ] as const).map((opt) => {
                                            const isAuctionOnly = opt.auctionOnly
                                            const isRetailListing = formData.listingType !== 'AUCTION'
                                            const isLocked = isAuctionOnly && isRetailListing
                                            const active = formData.writeOffCategory === opt.value

                                            if (isLocked) {
                                                return (
                                                    <div key={opt.value} title="Only available for Auction listings"
                                                        className="p-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] text-center flex flex-col gap-0.5 opacity-50 cursor-not-allowed select-none relative"
                                                    >
                                                        <Lock size={10} className="absolute top-2 right-2 text-[var(--text-muted)]" />
                                                        <span className="text-sm font-bold text-[var(--text-muted)]">{opt.label}</span>
                                                        <span className="text-[10px] leading-tight text-[var(--text-muted)]">Auction only</span>
                                                    </div>
                                                )
                                            }

                                            return (
                                                <button key={opt.value} type="button"
                                                    onClick={() => set("writeOffCategory", opt.value)}
                                                    className={`p-3 rounded-xl border text-center transition-all flex flex-col gap-0.5 ${active
                                                        ? isAuctionOnly
                                                            ? "border-amber-600 bg-amber-50 text-amber-900 dark:border-amber-400 dark:bg-amber-500/15 dark:text-amber-100"
                                                            : "border-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-100"
                                                        : "border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-blue-500/60"
                                                    }`}
                                                >
                                                    <span className="text-sm font-bold">{opt.label}</span>
                                                    <span className="text-[10px] leading-tight opacity-70">{opt.desc}</span>
                                                </button>
                                            )
                                        })}
                                    </div>
                                    {/* Context-aware hint */}
                                    {formData.listingType !== 'AUCTION' && (
                                        <p className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                                            <Lock size={10} /> Cat A and Cat B are locked — they require an <strong className="text-[var(--text-secondary)]">Auction listing</strong> to enable.
                                        </p>
                                    )}
                                    {formData.listingType === 'AUCTION' && (formData.writeOffCategory === 'CAT_A' || formData.writeOffCategory === 'CAT_B') && (
                                        <p className="text-[11px] text-amber-400 flex items-center gap-1.5">
                                            <AlertTriangle size={11} /> Cat A/B write-offs will be auctioned for parts or scrapping only and cannot be re-registered.
                                        </p>
                                    )}
                                </div>

                                {/* Stolen / Recovered */}
                                <div className="space-y-2">
                                    <label className="text-sm font-bold uppercase text-[var(--text-secondary)]">Has this vehicle ever been reported stolen or recovered? *</label>
                                    <div className="flex gap-3">
                                        {([{ label: 'Yes', val: true }, { label: 'No', val: false }] as const).map(({ label, val }) => (
                                            <button key={label} type="button"
                                                onClick={() => set("stolenRecovered", val)}
                                                className={`flex-1 py-2.5 rounded-xl border text-sm font-semibold transition-all ${formData.stolenRecovered === val
                                                    ? val ? "border-amber-600 bg-amber-50 text-amber-900 dark:border-amber-400 dark:bg-amber-500/15 dark:text-amber-100" : "border-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-100"
                                                    : "border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-blue-500/60"
                                                    }`}
                                            >
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Outstanding Finance */}
                                <div className="space-y-2">
                                    <label className="text-sm font-bold uppercase text-[var(--text-secondary)]">Is there currently outstanding finance on this vehicle? *</label>
                                    <div className="flex gap-3">
                                        {([{ label: 'Yes', val: true }, { label: 'No', val: false }] as const).map(({ label, val }) => (
                                            <button key={label} type="button"
                                                onClick={() => set("hasOutstandingFinance", val)}
                                                className={`flex-1 py-2.5 rounded-xl border text-sm font-semibold transition-all ${formData.hasOutstandingFinance === val
                                                    ? val ? "border-amber-600 bg-amber-50 text-amber-900 dark:border-amber-400 dark:bg-amber-500/15 dark:text-amber-100" : "border-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-100"
                                                    : "border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-blue-500/60"
                                                    }`}
                                            >
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                    {formData.hasOutstandingFinance === true && (
                                        <p className="text-xs text-amber-400 flex items-center gap-1.5">
                                            <AlertTriangle size={12} /> Listing with outstanding finance requires lender consent. Buyers will be informed.
                                        </p>
                                    )}
                                </div>

                                {/* Legal Registered Keeper */}
                                <div className="space-y-2">
                                    <label className="text-sm font-bold uppercase text-[var(--text-secondary)]">{isCaravan ? 'Are you the legal owner of this caravan? *' : 'Are you the legal registered keeper of this vehicle? *'}</label>
                                    <div className="flex gap-3">
                                        {([{ label: 'Yes', val: true }, { label: 'No — I am not the keeper', val: false }] as const).map(({ label, val }) => (
                                            <button key={label} type="button"
                                                onClick={() => set("isLegalRegisteredKeeper", val)}
                                                className={`flex-1 py-2.5 rounded-xl border text-sm font-semibold transition-all ${formData.isLegalRegisteredKeeper === val
                                                    ? val ? "border-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-400 dark:bg-emerald-500/15 dark:text-emerald-100" : "border-blue-600 bg-blue-50 text-blue-900 dark:border-sky-400 dark:bg-sky-500/15 dark:text-sky-100"
                                                    : "border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-blue-500/60"
                                                    }`}
                                            >
                                                {isCaravan && val === false ? 'No — I am selling for the owner' : label}
                                            </button>
                                        ))}
                                    </div>
                                    {formData.isLegalRegisteredKeeper === false && (
                                        <div className="mt-3 space-y-2">
                                            <p className="text-xs text-amber-400 flex items-center gap-1.5">
                                                <AlertTriangle size={12} /> {isCaravan ? 'You may still list this caravan with authority from its owner. Tell us your relationship to the owner.' : 'You may still list this vehicle, but please tell us your relationship to the legal registered keeper.'}
                                            </p>
                                            <SelectField
                                                label={isCaravan ? 'Relationship to the caravan owner' : 'Relationship to the registered keeper'}
                                                required
                                                error={hasAttemptedNext && !formData.notOwnerRelationship}
                                                value={notOwnerRelSelect}
                                                onChange={handleNotOwnerRelSelectChange}
                                                options={NOT_OWNER_RELATIONSHIP_OPTIONS as unknown as { value: string; label: string }[]}
                                            />
                                            {hasAttemptedNext && !formData.notOwnerRelationship && (
                                                <p className="text-red-400 text-xs mt-1">{isCaravan ? 'Please select your relationship to the caravan owner.' : 'Please select your relationship to the registered keeper.'}</p>
                                            )}
                                            {notOwnerRelSelect === 'Other' && (
                                                <input
                                                    type="text"
                                                    placeholder="Please specify your relationship"
                                                    value={notOwnerRelOther}
                                                    onChange={(e) => handleNotOwnerRelOtherChange(e.target.value)}
                                                    className="mt-2 w-full px-4 py-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] text-[var(--text-primary)] text-sm placeholder:text-[var(--text-muted)] focus:outline-none focus:border-blue-500/50"
                                                />
                                            )}
                                        </div>
                                    )}
                                </div>

                                {/* Imported */}
                                <div className="space-y-2">
                                    <label className="text-sm font-bold uppercase text-[var(--text-secondary)]">Is this vehicle an import?</label>
                                    <div className="flex gap-3">
                                        {([{ label: 'Yes', val: true }, { label: 'No', val: false }] as const).map(({ label, val }) => (
                                            <button key={label} type="button"
                                                onClick={() => set("isImported", val)}
                                                className={`flex-1 py-2.5 rounded-xl border text-sm font-semibold transition-all ${formData.isImported === val
                                                    ? "border-blue-600 bg-blue-50 text-blue-900 dark:border-sky-400 dark:bg-sky-500/15 dark:text-sky-100"
                                                    : "border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-blue-500/60"
                                                    }`}
                                            >
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Native checkbox: the entire label is the click target, including mobile. */}
                                <label
                                    htmlFor="seller-declaration-acknowledged"
                                    className={`group flex w-full items-start gap-3 sm:gap-4 rounded-xl border-2 p-3 sm:p-4 cursor-pointer transition-colors
                                        ${formData.declarationAcknowledged
                                            ? "border-emerald-600 bg-emerald-50 dark:border-emerald-400 dark:bg-emerald-500/15"
                                            : confirmCheckboxMissing
                                                ? "border-red-600 bg-red-50 dark:border-red-400 dark:bg-red-500/10"
                                                : "border-slate-400 bg-white dark:border-slate-400 dark:bg-slate-800/60 hover:border-blue-600 dark:hover:border-sky-400"}`}
                                >
                                    <input
                                        id="seller-declaration-acknowledged"
                                        type="checkbox"
                                        checked={formData.declarationAcknowledged}
                                        onChange={event => set("declarationAcknowledged", event.target.checked)}
                                        aria-invalid={confirmCheckboxMissing}
                                        aria-describedby={declarationError ? "seller-declaration-error" : "seller-declaration-help"}
                                        className="peer sr-only"
                                    />
                                    <span
                                        aria-hidden="true"
                                        className={`mt-0.5 flex h-7 w-7 min-w-7 shrink-0 items-center justify-center rounded-md border-[3px] transition-all
                                            peer-focus-visible:outline peer-focus-visible:outline-4 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-blue-500
                                            ${formData.declarationAcknowledged
                                                ? "border-emerald-700 bg-emerald-600 dark:border-emerald-300 dark:bg-emerald-600"
                                                : "border-slate-700 bg-white dark:border-slate-100 dark:bg-slate-900"}`}
                                    >
                                        {formData.declarationAcknowledged && <CheckCircle size={19} strokeWidth={3} className="text-white" />}
                                    </span>
                                    <span id="seller-declaration-help" className="text-sm sm:text-base font-medium leading-relaxed text-[var(--text-primary)]">
                                        <strong className="block mb-1 font-bold">I confirm these declarations *</strong>
                                        {accountNoticeRoute ? 'I confirm that the vehicle-specific declarations above are true and accurate to the best of my knowledge.' : PARTNER_DISCLOSURE.text}
                                        {!formData.declarationAcknowledged && <span className="block mt-2 text-xs sm:text-sm font-semibold text-[var(--text-secondary)]">Tick this box to continue.</span>}
                                    </span>
                                </label>
                                <p className="mt-2 text-sm">{accountNoticeRoute ? (accountNoticeState?.accepted ? "Your account BuySmart acknowledgement is saved; it is not repeated here. " : "Review the BuySmart notice once in Account Terms before partner sharing. ") : `Disclosure ${PARTNER_DISCLOSURE.version}. `}Read the <a href={PARTNER_DISCLOSURE.partnerPrivacyUrl} target="_blank" rel="noopener noreferrer" className="underline">SimpleDMS BuySmart privacy notice</a>, the <Link href="/terms-review" target="_blank" className="underline">Terms</Link> and <Link href="/privacy-policy" target="_blank" className="underline">Privacy Policy</Link>.</p>

                                {declarationError && (
                                    <p id="seller-declaration-error" role="alert" className="flex items-start gap-2 rounded-lg border border-red-500/50 bg-red-50 px-3 py-2.5 text-sm font-semibold leading-relaxed text-red-800 dark:bg-red-500/15 dark:text-red-200">
                                        <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
                                        <span>{declarationError}</span>
                                    </p>
                                )}
                            </div>

                            {/* Delivery Options */}
                            <div className="border-t border-[var(--border-default)] pt-4 space-y-3">
                                <h3 className="text-sm font-bold text-[var(--text-secondary)] uppercase tracking-wide">
                                    Delivery Options
                                </h3>
                                <label className="flex items-center gap-3 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={formData.deliveryAvailable}
                                        onChange={(e) => set('deliveryAvailable', e.target.checked)}
                                        className="w-4 h-4 rounded border-white/20 bg-[var(--bg-card)] text-primary focus:ring-primary"
                                    />
                                    <span className="text-sm text-[var(--text-secondary)]">Offer delivery for this listing</span>
                                </label>
                                {formData.deliveryAvailable && (
                                    <div className="space-y-3 pl-7">
                                        <div>
                                            <label className="block text-xs text-[var(--text-muted)] mb-1">
                                                Price per mile <span className="text-[var(--text-muted)]">(e.g. 0.50)</span>
                                            </label>
                                            <div className="relative">
                                                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] text-sm">£</span>
                                                <Input
                                                    type="number"
                                                    step="0.01"
                                                    min="0"
                                                    placeholder="e.g. 0.50"
                                                    value={formData.deliveryPricePerMile}
                                                    onChange={(e) => set('deliveryPricePerMile', e.target.value)}
                                                    className={`${inputCls} pl-7`}
                                                />
                                            </div>
                                        </div>
                                        <div>
                                            <label className="block text-xs text-[var(--text-muted)] mb-1">
                                                Maximum delivery radius <span className="text-[var(--text-muted)]">(miles — leave blank for UK-wide)</span>
                                            </label>
                                            <Input
                                                type="number"
                                                step="1"
                                                min="1"
                                                placeholder="e.g. 100"
                                                value={formData.deliveryMaxMiles}
                                                onChange={(e) => set('deliveryMaxMiles', e.target.value)}
                                                className={inputCls}
                                            />
                                        </div>
                                    </div>
                                )}
                            </div>

                            {isVerifyingHpiPayment && (
                                <div className="flex items-center gap-2 p-3 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-300 text-sm">
                                    <Loader2 size={14} className="animate-spin shrink-0" /> Verifying your vehicle history report payment…
                                </div>
                            )}
                            {hpiVerifyError && (
                                <div className="flex items-center gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-300 text-sm">
                                    <AlertTriangle size={14} className="shrink-0" /> {hpiVerifyError}
                                </div>
                            )}

                            {/* Optional HPI add-on (shown after VRM lookup) */}
                            {!isCaravan && dvlaSuccess && (
                                <HpiBaitSection
                                    isUnlocked={isHpiUnlocked}
                                    onUnlock={() => setShowHpiModal(true)}
                                />
                            )}
                        </div>
                    )}

                    {/* ── STEP 3: Pricing ───────────────────────────────────────────────── */}
                    {currentStep === 3 && (
                        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4">
                            <h2 className="text-xl font-bold font-heading border-b border-[var(--border-default)] pb-4">{isAuction ? "Vehicle Value" : "Pricing"}</h2>

                            {isLeisure ? (
                                <p className="rounded-xl border border-blue-500/25 bg-blue-500/10 p-4 text-sm text-[var(--text-secondary)]">
                                    Enter your own caravan or campervan price. CarMazium does not suggest an automated valuation for this category.
                                </p>
                            ) : (
                                <VehicleValuationCard
                                    valuation={valuation}
                                    loading={valuationLoading}
                                    error={valuationError}
                                    mode={isAuction ? "auction" : "retail"}
                                    onApply={applyValuation}
                                />
                            )}

                            <div className="p-4 rounded-xl bg-primary/5 border border-primary/20">
                                {isAuction ? (
                                    <>
                                        <p className="text-xs text-primary font-semibold mb-1">📊 Estimated Market Value</p>
                                        <p className="text-xs text-[var(--text-muted)]">This isn&apos;t shown to bidders. CarMazium uses it to set the <strong className="text-[var(--text-primary)]">Opening Bid</strong> automatically at 70% of this value, while you still control the reserve and optional Buy It Now price.</p>
                                    </>
                                ) : (
                                    <>
                                        <p className="text-xs text-primary font-semibold mb-1">💰 Set Your Price Range</p>
                                        <p className="text-xs text-[var(--text-muted)]">Define your price points for your vehicle. The <strong className="text-[var(--text-primary)]">Asking Price</strong> is displayed publicly. The <strong className="text-[var(--text-primary)]">Lower (Min)</strong> defines your acceptable offer floor.</p>
                                    </>
                                )}
                            </div>

                            <div className={`grid grid-cols-1 ${isAuction ? '' : 'md:grid-cols-2'} gap-4`}>
                                {/* Lower (Minimum) — classified listings only; auctions use bids, not offers */}
                                {!isAuction && (
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold uppercase text-[var(--text-muted)] flex items-center gap-1">
                                            Lower (Min)
                                            <InfoTooltip text="The minimum price you'd accept. Bids below this are rejected. Not shown publicly." />
                                        </label>
                                        <div className="relative">
                                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] text-lg">£</span>
                                            <Input id="listing-required-minimum" type="number" placeholder="e.g. 18000" value={formData.priceMin}
                                                onChange={(e) => set("priceMin", e.target.value)}
                                                className={`${inputCls} pl-8 text-lg h-14 ${formData.priceMin && formData.priceAsking && parseFloat(formData.priceMin) > parseFloat(formData.priceAsking) ? 'border-red-500' : ''}`} />
                                        </div>
                                        <p className="text-[10px] text-[var(--text-secondary)]">Floor price — not visible to buyers</p>
                                    </div>
                                )}

                                {/* Asking Price / Estimated Market Value */}
                                <div className="space-y-2">
                                    <label className="text-sm font-bold uppercase text-primary flex items-center gap-1">
                                        {isAuction ? "Estimated Market Value *" : "Asking Price *"}
                                        <InfoTooltip text={isAuction
                                            ? "Your best estimate of the car's market value. CarMazium uses it to calculate the auction opening bid at 70% — never shown to bidders."
                                            : "This is the price displayed on your listing. Buyers will see this as the advertised price."} />
                                    </label>
                                    <div className="relative">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-primary text-lg font-bold">£</span>
                                        <Input id="listing-required-asking" type="number" placeholder="e.g. 20000" value={formData.priceAsking}
                                            onChange={(e) => set("priceAsking", e.target.value)}
                                            className={`${inputCls} pl-8 text-lg h-14 border-primary/30 focus:border-primary ring-1 ring-primary/10`} />
                                    </div>
                                    <p className="text-[10px] text-primary/60 font-semibold">{isAuction ? "Internal reference only — required" : "Displayed on listing — required"}</p>
                                </div>
                            </div>

                            {!isAuction && formData.priceMin && formData.priceAsking && parseFloat(formData.priceMin) > parseFloat(formData.priceAsking) && (
                                <p className="text-xs text-red-400 flex items-center gap-1"><AlertTriangle size={12} /> Lower price cannot be higher than the asking price.</p>
                            )}

                            {!isAuction && formData.priceAsking && (() => {
                                const pMin = parseFloat(formData.priceMin) || 0
                                const pAsk = parseFloat(formData.priceAsking) || 0
                                if (pAsk <= 0) return null
                                return (
                                    <div className="p-4 rounded-xl bg-white/[0.02] border border-[var(--border-default)]">
                                        <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-widest text-[var(--text-muted)] mb-3">
                                            <span>Your Price Range</span>
                                            <span className="text-emerald-400">✓ Valid</span>
                                        </div>
                                        {/* Visual bar */}
                                        <div className="relative h-3 bg-[var(--bg-input)] rounded-full overflow-hidden">
                                            {pMin > 0 && pAsk > pMin && (
                                                <div className="absolute inset-y-0 bg-gradient-to-r from-amber-500/40 to-primary/60 rounded-full" style={{ left: '5%', right: '5%' }} />
                                            )}
                                        </div>
                                        <div className="flex items-center justify-between mt-2">
                                            <span className="text-xs text-amber-400 font-bold tabular-nums">{pMin > 0 ? formatPrice(pMin) : '—'}</span>
                                            <span className="text-sm text-primary font-black tabular-nums">{formatPrice(pAsk)}</span>
                                        </div>
                                        <div className="flex items-center justify-between mt-0.5">
                                            <span className="text-[9px] text-[var(--text-secondary)] uppercase">Lower</span>
                                            <span className="text-[9px] text-primary/60 uppercase font-bold">Asking</span>
                                        </div>
                                    </div>
                                )
                            })()}

                            {/* ── Badge Plan Cards ───────────────────────────────── */}
                            <div className="pt-2">
                                <div className="flex items-start justify-between gap-3 mb-3">
                                    <h3 className="text-sm font-bold uppercase text-[var(--text-muted)] flex items-center gap-2">
                                        <Shield size={16} className="text-primary" /> {isAuction ? "Auction Listing" : "Seller Badges"}
                                    </h3>
                                    {!editId && <button
                                        type="button"
                                        onClick={() => setSellingMethod(null)}
                                        className={buttonVariants({ variant: "outline", size: "sm", className: "shrink-0" })}
                                    >
                                        Change listing method
                                    </button>}
                                </div>
                                <p className="text-xs text-[var(--text-muted)] mb-4">
                                    {isAuction
                                        ? "You chose to list this vehicle for auction."
                                        : "Choose Basic £1, Standard £10 with a vehicle history report included, or Premium £25 with a vehicle history report and a 28-day Featured Boost included."}
                                </p>

                                <div className={`grid grid-cols-1 gap-3 ${isAuction ? 'md:grid-cols-1 max-w-sm' : 'md:grid-cols-3'}`}>
                                    {isAuction ? (
                                        /* Auction — listing type already chosen on the landing screen; this only confirms badgeTier */
                                        <button type="button"
                                            onClick={() => set('badgeTier', 'FREE')}
                                            className="relative rounded-xl border p-4 text-left transition-all border-orange-500 bg-orange-500/10 ring-1 ring-orange-500/50"
                                        >
                                            <span className="absolute top-2 right-2 text-[10px] bg-orange-500 text-white font-bold px-2 py-0.5 rounded-full">Selected</span>
                                            <p className="text-orange-400 font-bold text-sm mb-1 flex items-center gap-1"><Gavel size={14} /> Auction</p>
                                            <div className="mb-3">
                                                <p className="text-2xl font-black">Free</p>
                                                <p className="text-[10px] text-orange-400/70 font-semibold">£0 seller listing fee</p>
                                            </div>
                                            <ul className="space-y-1.5 text-xs text-[var(--text-muted)]">
                                                <li className="flex items-center gap-1.5"><CheckCircle size={12} className="text-emerald-400" /> Open bidding</li>
                                                <li className="flex items-center gap-1.5"><CheckCircle size={12} className="text-emerald-400" /> 24-hour auction</li>
                                                <li className="flex items-center gap-1.5"><CheckCircle size={12} className="text-emerald-400" /> Verified Traders can bid</li>
                                                <li className="flex items-center gap-1.5 text-[var(--text-secondary)]"><X size={12} /> No trust badges</li>
                                            </ul>
                                            <div className="flex items-start gap-1.5 mt-3 pt-3 border-t border-[var(--border-default)]">
                                                <Lock size={10} className="text-amber-500/70 shrink-0 mt-0.5" />
                                                <p className="text-[10px] text-amber-500/70 leading-tight">Sellers can list for auction; only verified Traders can bid</p>
                                            </div>
                                        </button>
                                    ) : (
                                        <>
                                            {/* Basic */}
                                            <button type="button"
                                                onClick={() => set('badgeTier', 'BASIC')}
                                                className={`relative rounded-xl border p-4 text-left transition-all ${formData.badgeTier === 'BASIC'
                                                    ? 'border-primary bg-primary/10 ring-1 ring-primary/50'
                                                    : 'border-[var(--border-default)] bg-white/[0.02] hover:border-primary/30'
                                                    }`}
                                            >
                                                {formData.badgeTier === 'BASIC' && <span className="absolute top-2 right-2 text-[10px] bg-primary text-black font-bold px-2 py-0.5 rounded-full">Selected</span>}
                                                <p className="text-[var(--text-primary)] font-bold text-sm mb-1">Basic</p>
                                                <p className="text-2xl font-black text-[var(--text-primary)] mb-3">£1</p>
                                                <ul className="space-y-1.5 text-xs text-[var(--text-muted)]">
                                                    <li className="flex items-center gap-1.5"><CheckCircle size={12} className="text-emerald-400" /> Standard listing</li>
                                                    <li className="flex items-center gap-1.5"><CheckCircle size={12} className="text-emerald-400" /> Offer range system</li>
                                                    <li className="flex items-center gap-1.5 text-[var(--text-secondary)]"><X size={12} /> No trust badges</li>
                                                </ul>
                                            </button>

                                            {!isCaravan && (<>
                                             {/* Standard */}
                                            <button type="button"
                                                onClick={() => set('badgeTier', 'STANDARD')}
                                                className={`relative rounded-xl border p-4 text-left transition-all ${formData.badgeTier === 'STANDARD'
                                                    ? 'border-blue-500 bg-blue-500/10 ring-1 ring-blue-500/50'
                                                    : 'border-[var(--border-default)] bg-white/[0.02] hover:border-primary/30'
                                                    }`}
                                            >
                                                {formData.badgeTier === 'STANDARD' && <span className="absolute top-2 right-2 text-[10px] bg-blue-500 text-white font-bold px-2 py-0.5 rounded-full">Selected</span>}
                                                <p className="text-blue-400 font-bold text-sm mb-1 flex items-center gap-1"><Shield size={14} /> Standard</p>
                                                <p className="text-2xl font-black text-[var(--text-primary)] mb-3">£10</p>
                                                <ul className="space-y-1.5 text-xs text-[var(--text-muted)]">
                                                    <li className="flex items-center gap-1.5"><CheckCircle size={12} className="text-emerald-400" /> Everything in Basic</li>
                                                    <li className="flex items-center gap-1.5"><BadgeCheck size={12} className="text-blue-400" /> Vehicle history report included</li>
                                                    <li className="flex items-center gap-1.5"><BadgeCheck size={12} className="text-blue-400" /> Verified Seller badge</li>
                                                </ul>
                                            </button>

                                            {/* Premium */}
                                            <button type="button"
                                                onClick={() => set('badgeTier', 'PREMIUM')}
                                                className={`relative rounded-xl border p-4 text-left transition-all ${formData.badgeTier === 'PREMIUM'
                                                    ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/50'
                                                    : 'border-[var(--border-default)] bg-white/[0.02] hover:border-primary/30'
                                                    }`}
                                            >
                                                <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 text-[10px] bg-gradient-to-r from-amber-500 to-orange-500 text-white font-bold px-3 py-0.5 rounded-full flex items-center gap-1"><Sparkles size={10} /> Best Value</span>
                                                {formData.badgeTier === 'PREMIUM' && <span className="absolute top-2 right-2 text-[10px] bg-amber-500 text-black font-bold px-2 py-0.5 rounded-full">Selected</span>}
                                                <p className="text-amber-400 font-bold text-sm mb-1 mt-1 flex items-center gap-1"><Star size={14} /> Premium</p>
                                                <p className="text-2xl font-black text-[var(--text-primary)] mb-3">£25</p>
                                                <ul className="space-y-1.5 text-xs text-[var(--text-muted)]">
                                                    <li className="flex items-center gap-1.5"><CheckCircle size={12} className="text-emerald-400" /> Everything in Standard, including a vehicle history report</li>
                                                    <li className="flex items-center gap-1.5"><Star size={12} className="text-amber-400" /> Premium listing badge and presentation</li>
                                                    <li className="flex items-center gap-1.5"><Zap size={12} className="text-amber-400" /> Featured Boost included for 28 days</li>
                                                </ul>
                                            </button>

                                         </>)}
                                        </>
                                    )}
                                </div>

                                {formData.vrm && (isAuction || formData.badgeTier === 'BASIC') && (
                                    <HpiBaitSection
                                        isUnlocked={isHpiUnlocked}
                                        onUnlock={() => setShowHpiModal(true)}
                                    />
                                )}
                                {!isAuction && (formData.badgeTier === 'STANDARD' || formData.badgeTier === 'PREMIUM') && (
                                    <div className="mt-4 rounded-xl border border-blue-500/25 bg-blue-500/10 p-4 text-sm text-blue-200">
                                        <div className="flex items-center gap-2 font-bold">
                                            <BadgeCheck size={16} /> Vehicle history report included with this package
                                        </div>
                                        <p className="mt-1 text-xs text-[var(--text-muted)]">No separate vehicle history report payment is required. The report request is created automatically when the listing package payment succeeds.</p>
                                    </div>
                                )}
                            </div>

                            {/* ── Attention Label ─────────────────────────────────── */}
                            <div className="border border-[var(--border-default)] bg-[var(--bg-input)] rounded-xl p-5 space-y-4">
                                <div>
                                    <h3 className="text-sm font-bold uppercase text-[var(--text-muted)] tracking-wider flex items-center gap-2">
                                        <Sparkles size={14} className="text-amber-400" /> Attention Label
                                        <span className="text-[10px] text-[var(--text-secondary)] normal-case font-normal">(optional)</span>
                                    </h3>
                                    <p className="text-xs text-[var(--text-muted)] mt-1">Add a promotional ribbon to your listing card to grab buyer attention.</p>
                                </div>
                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                    {BANNER_LABELS.map(({ value, color }) => {
                                        const active = formData.bannerLabel === value
                                        return (
                                            <button key={value} type="button"
                                                onClick={() => set("bannerLabel", active ? "" : value)}
                                                className={`relative flex items-center gap-2 px-3 py-2.5 rounded-lg border text-xs font-semibold transition-all text-left ${active ? 'border-primary bg-primary/10 text-primary' : 'border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-primary/30 hover:text-gray-200'}`}
                                            >
                                                <span className={`w-2.5 h-2.5 rounded-sm shrink-0 ${color}`} />
                                                {value}
                                                {active && <CheckCircle size={12} className="text-primary ml-auto shrink-0" />}
                                            </button>
                                        )
                                    })}
                                </div>
                                <div>
                                    <label className="text-xs font-bold text-[var(--text-muted)] uppercase tracking-wider block mb-1.5">Or write your own custom label</label>
                                    <input
                                        type="text"
                                        maxLength={40}
                                        placeholder="e.g. Just Reduced!"
                                        value={BANNER_LABELS.some(b => b.value === formData.bannerLabel) ? '' : formData.bannerLabel}
                                        onChange={(e) => set("bannerLabel", e.target.value)}
                                        className="w-full px-3 py-2.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-default)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-primary/50"
                                    />
                                </div>
                                {formData.bannerLabel && (
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs text-[var(--text-muted)]">Preview:</span>
                                        <span className={`text-[10px] font-bold uppercase tracking-wider text-white px-2.5 py-1 rounded-md ${BANNER_LABELS.find(b => b.value === formData.bannerLabel)?.color ?? 'bg-primary/90'}`}>
                                            {formData.bannerLabel}
                                        </span>
                                        <button type="button" onClick={() => set("bannerLabel", "")} className="text-[var(--text-secondary)] hover:text-[var(--text-muted)] transition-colors ml-1">
                                            <X size={12} />
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* ── STEP 4: Auction Schedule (auction listings only) ──────────────── */}
                    {currentStep === 4 && isAuction && (
                        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4">
                            <h2 className="text-xl font-bold font-heading border-b border-[var(--border-default)] pb-4 flex items-center gap-2">
                                <Gavel size={20} className="text-orange-400" /> Schedule Your Auction
                            </h2>

                            <div className="p-4 rounded-xl bg-orange-500/5 border border-orange-500/20">
                                <p className="text-xs text-orange-400 font-bold mb-1">Live Auction — 24-Hour Fixed Duration</p>
                                <p className="text-xs text-[var(--text-muted)]">Your auction will run for exactly 24 hours. Anti-snipe protection automatically extends bidding by 3 minutes if a bid arrives in the final 3 minutes.</p>
                            </div>

                            {/* Start Mode Toggle */}
                            <div className="space-y-3">
                                <label className="text-sm font-bold uppercase text-[var(--text-muted)]">When to Start *</label>
                                <div className="grid grid-cols-2 gap-3">
                                    <button type="button"
                                        onClick={() => setAuctionSchedule(prev => ({ ...prev, startTime: 'NOW' }))}
                                        className={`p-4 rounded-xl border text-left transition-all ${auctionSchedule.startTime === 'NOW' ? 'border-orange-500 bg-orange-500/10 text-orange-300' : 'border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-primary/30'}`}
                                    >
                                        <p className="font-bold text-sm mb-0.5">⚡ Start Immediately</p>
                                        <p className="text-[10px] opacity-70">Auction goes live right now</p>
                                    </button>
                                    <button type="button"
                                        onClick={() => setAuctionSchedule(prev => ({ ...prev, startTime: prev.startTime === 'NOW' ? '' : prev.startTime }))}
                                        className={`p-4 rounded-xl border text-left transition-all ${auctionSchedule.startTime !== 'NOW' ? 'border-orange-500 bg-orange-500/10 text-orange-300' : 'border-[var(--border-default)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-primary/30'}`}
                                    >
                                        <p className="font-bold text-sm mb-0.5">📅 Schedule for Later</p>
                                        <p className="text-[10px] opacity-70">Pick a specific date &amp; time</p>
                                    </button>
                                </div>
                            </div>

                            {/* Start Date & Time — only shown for scheduled mode */}
                            {auctionSchedule.startTime !== 'NOW' && (<div className="space-y-2">
                                <label className="text-sm font-bold uppercase text-[var(--text-muted)]">Start Date &amp; Time *</label>
                                <Input
                                    id="listing-required-start"
                                    type="datetime-local"
                                    value={auctionSchedule.startTime === 'NOW' ? '' : auctionSchedule.startTime}
                                    min={new Date().toISOString().slice(0, 16)}
                                    onChange={e => setAuctionSchedule(prev => ({ ...prev, startTime: e.target.value }))}
                                    className={`${inputCls} h-14 ${hasAttemptedNext && !auctionSchedule.startTime ? 'border-red-500' : ''}`}
                                />
                                {auctionSchedule.startTime && auctionSchedule.startTime !== 'NOW' && (
                                    <p className="text-xs text-orange-400/80 flex items-center gap-1.5">
                                        <Clock size={12} /> Ends: {addHours(auctionSchedule.startTime, 24)}
                                    </p>
                                )}
                            </div>)}

                            {/* Auction Parameters */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div className="space-y-2">
                                    <label className="text-sm font-bold uppercase text-[var(--text-muted)] flex items-center gap-1">
                                        Reserve Price *
                                        <InfoTooltip text="The minimum price you'll accept. If bidding doesn't reach this, the auction ends with no sale. Hidden from buyers." />
                                    </label>
                                    <div className="relative">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] text-lg">£</span>
                                        <Input id="listing-required-reserve" type="number" placeholder="e.g. 15000"
                                            value={auctionSchedule.reservePrice}
                                            onChange={e => setAuctionSchedule(prev => ({ ...prev, reservePrice: e.target.value }))}
                                            className={`${inputCls} pl-8 h-14 ${hasAttemptedNext && !auctionSchedule.reservePrice ? 'border-red-500' : ''}`}
                                        />
                                    </div>
                                    <p className="text-[10px] text-[var(--text-secondary)]">Hidden from buyers — minimum you'll accept</p>
                                    {auctionMarketValue > 0 && (
                                        <div className="space-y-1">
                                            <p className="text-[10px] text-emerald-400">
                                                CarMazium suggested reserve: {formatPrice(reserveGuide.low)}–{formatPrice(reserveGuide.high)}
                                            </p>
                                            {auctionSchedule.reservePrice && parseFloat(auctionSchedule.reservePrice) > reserveGuide.high && (
                                                <p className={`text-[10px] flex items-start gap-1 ${parseFloat(auctionSchedule.reservePrice) >= auctionMarketValue ? 'text-red-400' : 'text-amber-400'}`}>
                                                    <AlertTriangle size={11} className="shrink-0 mt-0.5" />
                                                    {parseFloat(auctionSchedule.reservePrice) >= auctionMarketValue
                                                        ? "Your reserve is at or above the estimated market value. Dealer bidding may be very limited."
                                                        : "This reserve is above the suggested range and may reduce dealer interest."}
                                                </p>
                                            )}
                                        </div>
                                    )}
                                </div>

                                <div className="space-y-2">
                                    <label className="text-sm font-bold uppercase text-[var(--text-muted)] flex items-center gap-1">
                                        Opening Bid
                                        <InfoTooltip text="CarMazium automatically starts bidding at 70% of your Estimated Market Value. This lets dealers make a genuine offer up to 30% below market value while keeping the auction competitive." />
                                    </label>
                                    <div className="relative">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] text-lg">£</span>
                                        <Input
                                            type="number"
                                            value={platformOpeningBid > 0 ? platformOpeningBid : ''}
                                            readOnly
                                            className={`${inputCls} pl-8 h-14 bg-[var(--bg-card)] cursor-not-allowed opacity-90`}
                                        />
                                    </div>
                                    <p className="text-[10px] text-emerald-400">
                                        Automatically set to 70% of the {formatPrice(auctionMarketValue)} Estimated Market Value.
                                    </p>
                                </div>

                                <div className="space-y-2">
                                    <label className="text-sm font-bold uppercase text-[var(--text-muted)] flex items-center gap-1">
                                        Min. Bid Increment *
                                        <InfoTooltip text="Each new bid must exceed the current highest bid by at least this amount." />
                                    </label>
                                    <div className="relative">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] text-lg">£</span>
                                        <Input id="listing-required-increment" type="number" placeholder="e.g. 100"
                                            value={auctionSchedule.minIncrement}
                                            onChange={e => setAuctionSchedule(prev => ({ ...prev, minIncrement: e.target.value }))}
                                            className={`${inputCls} pl-8 h-14 ${hasAttemptedNext && !auctionSchedule.minIncrement ? 'border-red-500' : ''}`}
                                        />
                                    </div>
                                    <p className="text-[10px] text-[var(--text-secondary)]">Minimum amount each bid must exceed by</p>
                                </div>
                            </div>

                            <div className="space-y-2">
                                <label className="text-sm font-bold uppercase text-[var(--text-muted)] flex items-center gap-1">
                                    <Zap size={14} /> Buy It Now Price
                                    <span className="normal-case text-[var(--text-secondary)] font-normal tracking-normal ml-1">— optional</span>
                                    <InfoTooltip text="Lets a buyer request to end the auction immediately at this price. You'll still need to confirm the request." />
                                </label>
                                <div className="relative max-w-xs">
                                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] text-lg">£</span>
                                    <Input id="listing-required-buy-now" type="number" placeholder="Leave blank to disable"
                                        value={auctionSchedule.buyItNowPrice}
                                        onChange={e => setAuctionSchedule(prev => ({ ...prev, buyItNowPrice: e.target.value }))}
                                        className={`${inputCls} pl-8 h-14`}
                                    />
                                </div>
                                <p className="text-[10px] text-[var(--text-secondary)]">A buyer can request to buy it now at this price — you approve or decline the request</p>
                            </div>

                            {/* Summary card */}
                            {auctionSchedule.reservePrice && auctionSchedule.startingBid && auctionSchedule.startTime && (
                                <div className="rounded-xl border border-orange-500/20 bg-orange-500/5 p-4 space-y-3">
                                    <p className="text-xs font-bold uppercase tracking-wider text-orange-400 flex items-center gap-1.5"><Gavel size={12} /> Auction Summary</p>
                                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
                                        <div>
                                            <p className="text-[10px] text-[var(--text-muted)] uppercase mb-0.5">Reserve</p>
                                            <p className="text-[var(--text-primary)] font-black">{formatPrice(parseFloat(auctionSchedule.reservePrice))}</p>
                                        </div>
                                        <div>
                                            <p className="text-[10px] text-[var(--text-muted)] uppercase mb-0.5">Opening Bid</p>
                                            <p className="text-[var(--text-primary)] font-bold">{formatPrice(parseFloat(auctionSchedule.startingBid))}</p>
                                        </div>
                                        <div>
                                            <p className="text-[10px] text-[var(--text-muted)] uppercase mb-0.5">Min. Increment</p>
                                            <p className="text-[var(--text-primary)] font-bold">{formatPrice(parseFloat(auctionSchedule.minIncrement || '0'))}</p>
                                        </div>
                                        <div>
                                            <p className="text-[10px] text-[var(--text-muted)] uppercase mb-0.5">Duration</p>
                                            <p className="text-orange-400 font-bold">24 hours</p>
                                        </div>
                                    </div>
                                    <div className="border-t border-[var(--border-default)] pt-2 flex items-center justify-between text-xs text-[var(--text-muted)]">
                                        {auctionSchedule.startTime === 'NOW' ? (
                                            <span className="flex items-center gap-1"><Clock size={10} /> Starts: Immediately</span>
                                        ) : (
                                            <span className="flex items-center gap-1"><Clock size={10} /> Starts: {new Date(auctionSchedule.startTime).toLocaleString('en-GB')}</span>
                                        )}
                                        {auctionSchedule.startTime === 'NOW' ? (
                                            <span className="flex items-center gap-1"><Clock size={10} /> Ends: 24 hours from now</span>
                                        ) : (
                                            <span className="flex items-center gap-1"><Clock size={10} /> Ends: {addHours(auctionSchedule.startTime, 24)}</span>
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {/* ── STEP 4/5: Review ─────────────────────────────────────────────── */}
                    {currentStep === (isAuction ? 5 : 4) && (
                        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4">
                            <h2 className="text-xl font-bold font-heading border-b border-[var(--border-default)] pb-4">Review Your Listing</h2>

                            {/* Vehicle Info */}
                            <SummarySection title="Vehicle Identity" onEdit={() => goToStep(1)}>
                                {isHpiUnlocked && (
                                    <div className="mb-4 bg-blue-500/10 border border-blue-500/20 p-3 rounded-lg flex items-center gap-2">
                                         <Clock className="text-blue-400" size={16} />
                                         <span className="text-sm text-blue-300 font-bold tracking-wide">Vehicle History Report Requested — being prepared</span>
                                    </div>
                                )}
                                <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                                    <SummaryField label="VRM" value={formData.vrm} />
                                    {formData.vin && <SummaryField label="VIN" value={formData.vin} mono />}
                                    <SummaryField label="Make" value={formData.make} />
                                    <SummaryField label="Model" value={formData.model} />
                                    <SummaryField label="Year" value={formData.year} />
                                    {formData.bodyType && <SummaryField label="Body" value={formData.bodyType} />}
                                    {formData.location && <SummaryField label="Location" value={formData.location} />}
                                </div>
                            </SummarySection>

                            {/* Media */}
                            <SummarySection title={`Photos (${formData.images.length})`} onEdit={() => goToStep(2)}>
                                <div className="grid grid-cols-4 md:grid-cols-6 gap-2">
                                    {formData.images.slice(0, 12).map((img, i) => (
                                        <div key={i} className="relative aspect-square rounded-lg overflow-hidden border border-[var(--border-default)]">
                                            <Image src={img} alt={`Photo ${i + 1}`} fill className="object-cover" sizes="80px" />
                                        </div>
                                    ))}
                                </div>
                            </SummarySection>

                            {/* Videos */}
                            {formData.videoUrls && formData.videoUrls.length > 0 && (
                                <SummarySection title={`Videos (${formData.videoUrls.length})`} onEdit={() => goToStep(2)}>
                                    <div className="space-y-4">
                                        {formData.videoUrls.map((url, i) => {
                                            // Extract YouTube embed URL
                                            let ytEmbedUrl: string | null = null
                                            const shortMatch = url.match(/youtu\.be\/([^?&]+)/)
                                            if (shortMatch) ytEmbedUrl = `https://www.youtube.com/embed/${shortMatch[1]}`
                                            if (!ytEmbedUrl) {
                                                try {
                                                    const u = new URL(url)
                                                    const v = u.searchParams.get('v')
                                                    if (v) ytEmbedUrl = `https://www.youtube.com/embed/${v}`
                                                    const shortsMatch = url.match(/\/shorts\/([^?&]+)/)
                                                    if (shortsMatch) ytEmbedUrl = `https://www.youtube.com/embed/${shortsMatch[1]}`
                                                } catch { /* invalid URL */ }
                                            }

                                            let platform = 'Video'
                                            if (url.includes('youtube.com') || url.includes('youtu.be')) platform = 'YouTube'
                                            else if (url.includes('instagram.com')) platform = 'Instagram'
                                            else if (url.includes('facebook.com') || url.includes('fb.watch')) platform = 'Facebook'
                                            else if (url.includes('twitter.com') || url.includes('x.com')) platform = 'X / Twitter'

                                            if (ytEmbedUrl) {
                                                return (
                                                    <div key={i} className="rounded-xl overflow-hidden border border-[var(--border-default)] bg-black">
                                                        <div className="relative w-full" style={{ paddingBottom: '56.25%' }}>
                                                            <iframe
                                                                src={ytEmbedUrl}
                                                                title={`Video ${i + 1}`}
                                                                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                                                allowFullScreen
                                                                className="absolute inset-0 w-full h-full"
                                                            />
                                                        </div>
                                                    </div>
                                                )
                                            }

                                            return (
                                                <a key={i} href={url} target="_blank" rel="noopener noreferrer"
                                                    className="flex items-center gap-2 p-3 rounded-lg bg-[var(--bg-input)] border border-[var(--border-default)] hover:border-primary/30 transition-colors group">
                                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/20 shrink-0">{platform}</span>
                                                    <span className="text-xs text-blue-400 truncate flex-1 group-hover:text-blue-300">{url}</span>
                                                    <ArrowRight size={12} className="text-[var(--text-muted)] shrink-0" />
                                                </a>
                                            )
                                        })}
                                    </div>
                                </SummarySection>
                            )}

                            {/* Damage Records */}
                            {damageRecords.length > 0 && (
                                <SummarySection title={`Reported Damage (${damageRecords.length} zone${damageRecords.length !== 1 ? 's' : ''})`} onEdit={() => goToStep(2)}>
                                    <div className="space-y-2">
                                        {damageRecords.map((record, i) => (
                                            <div key={i} className="flex items-start gap-3 p-2 rounded-lg bg-[var(--bg-input)] border border-[var(--border-default)]">
                                                {record.photoUrl && (
                                                    <div className="relative w-12 h-12 rounded-md overflow-hidden flex-shrink-0 border border-[var(--border-default)]">
                                                        <Image src={record.photoUrl} alt={record.zone} fill className="object-cover" sizes="48px" />
                                                    </div>
                                                )}
                                                <div className="min-w-0">
                                                    <p className="text-sm font-semibold text-[var(--text-primary)]">{record.zone}</p>
                                                    <p className="text-xs text-[var(--text-muted)]">{record.description}</p>
                                                    <p className="text-[10px] text-[var(--text-secondary)] uppercase tracking-wide mt-0.5">{record.view} view</p>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </SummarySection>
                            )}

                            {/* Specs */}
                            <SummarySection title="Technical Specs" onEdit={() => goToStep(1)}>
                                <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                                    <SummaryField label="Mileage" value={parseInt(formData.mileage).toLocaleString() + " mi"} />
                                    <SummaryField label="Fuel" value={formData.fuelType} />
                                    <SummaryField label="Transmission" value={formData.transmission} />
                                    {formData.color && <SummaryField label="Colour" value={formData.color} />}
                                    {formData.engineSize && <SummaryField label="Engine" value={formData.engineSize + "cc"} />}
                                    {formData.bhp && <SummaryField label="BHP" value={formData.bhp} />}
                                    {formData.doors && <SummaryField label="Doors" value={formData.doors} />}
                                    {formData.seats && <SummaryField label="Seats" value={formData.seats} />}
                                    {formData.ulezCompliant !== null && <SummaryField label="ULEZ" value={formData.ulezCompliant ? "Compliant" : "Non-compliant"} />}
                                    {formData.euroStandard && <SummaryField label="Euro Standard" value={formData.euroStandard.replace("_", " ")} />}
                                    {formData.co2Emissions && <SummaryField label="CO₂" value={formData.co2Emissions + " g/km"} />}
                                </div>
                                {/* DVLA Data */}
                                {(formData.motStatus || formData.taxStatus || formData.monthOfFirstRegistration) && (
                                    <div className="mt-3 pt-3 border-t border-[var(--border-default)]">
                                        <p className="text-[10px] text-blue-400 uppercase font-bold mb-2 flex items-center gap-1"><Shield size={10} /> DVLA Data</p>
                                        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                                            {formData.motStatus && <SummaryField label="MOT Status" value={formData.motStatus} />}
                                            {formData.motExpiryDate && <SummaryField label="MOT Expiry" value={formData.motExpiryDate} />}
                                            {formData.taxStatus && <SummaryField label="Tax Status" value={formData.taxStatus} />}
                                            {formData.taxDueDate && <SummaryField label="Tax Due" value={formData.taxDueDate} />}
                                            {formData.monthOfFirstRegistration && <SummaryField label="First Registered" value={formData.monthOfFirstRegistration} />}
                                            {formData.firstUsedDate && <SummaryField label="First Used" value={formData.firstUsedDate} />}
                                            {formData.dateOfLastV5CIssued && <SummaryField label="Last V5C Issued" value={formData.dateOfLastV5CIssued} />}
                                            {formData.motHistory.length > 0 && <SummaryField label="MOT History Records" value={String(formData.motHistory.length)} />}
                                            {formData.primaryColour && <SummaryField label="Primary Colour" value={formData.primaryColour} />}
                                            {formData.wheelplan && <SummaryField label="Wheelplan" value={formData.wheelplan} />}
                                            {formData.typeApproval && <SummaryField label="Type Approval" value={formData.typeApproval} />}
                                        </div>
                                    </div>
                                )}
                                {formData.features.length > 0 && (
                                    <div className="mt-3 flex flex-wrap gap-1.5">
                                        {formData.features.map((f, i) => (
                                            <span key={i} className="text-xs bg-[var(--bg-input)] text-[var(--text-secondary)] px-2 py-1 rounded-md border border-[var(--border-default)]">{f}</span>
                                        ))}
                                    </div>
                                )}
                                {formData.title && <div className="mt-3 pt-3 border-t border-[var(--border-default)]"><p className="text-xs text-[var(--text-muted)] uppercase mb-1">Title</p><p className="text-[var(--text-primary)] font-semibold">{formData.title}</p></div>}
                                {formData.description && <p className="text-sm text-[var(--text-muted)] mt-2">{formData.description}</p>}
                            </SummarySection>

                            <SummarySection title="Pricing" onEdit={() => goToStep(3)}>
                                <div className="flex flex-col gap-3">
                                    {isAuction ? (
                                        <div>
                                            <p className="text-[10px] text-primary uppercase font-bold mb-0.5">Estimated Market Value</p>
                                            <p className="text-[var(--text-primary)] font-black text-2xl tabular-nums">{formatPrice(formData.priceAsking)}</p>
                                            <p className="text-[10px] text-[var(--text-muted)] mt-1">Internal guide value used to calculate the 70% opening bid.</p>
                                        </div>
                                    ) : (
                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <p className="text-[10px] text-[var(--text-muted)] uppercase mb-0.5">Lower</p>
                                                <p className="text-[var(--text-primary)] font-bold text-lg tabular-nums">{formData.priceMin ? formatPrice(formData.priceMin) : '—'}</p>
                                            </div>
                                            <div className="text-right">
                                                <p className="text-[10px] text-primary uppercase font-bold mb-0.5">Asking Price</p>
                                                <p className="text-[var(--text-primary)] font-black text-2xl tabular-nums">{formatPrice(formData.priceAsking)}</p>
                                            </div>
                                        </div>
                                    )}

                                    <div className="flex items-center gap-2 mt-1">
                                        {formData.badgeTier === 'FREE' && formData.listingType === 'AUCTION' && (
                                            <span className="text-xs bg-orange-500/15 text-orange-400 border border-orange-500/20 px-2 py-0.5 rounded-md flex items-center gap-1">🔨 For Auction — Free</span>
                                        )}
                                        {formData.badgeTier === 'BASIC' && (
                                            <span className="text-xs bg-white/10 text-[var(--text-muted)] px-2 py-0.5 rounded-md">Basic — £1</span>
                                        )}
                                        {!isCaravan && formData.badgeTier === 'STANDARD' && (
                                            <>
                                                <span className="text-xs bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded-md flex items-center gap-1"><BadgeCheck size={10} /> Standard — £10</span>
                                                <span className="text-xs bg-blue-500/10 text-blue-300 px-2 py-0.5 rounded-md">History Report Included</span>
                                                <span className="text-xs bg-blue-500/10 text-blue-300 px-2 py-0.5 rounded-md">Verified</span>
                                            </>
                                        )}
                                        {!isCaravan && formData.badgeTier === 'PREMIUM' && (
                                            <>
                                                <span className="text-xs bg-amber-500/20 text-amber-400 px-2 py-0.5 rounded-md flex items-center gap-1"><Star size={10} /> Premium — £25 · History Report + 28-day Boost</span>
                                                <span className="text-xs bg-amber-500/10 text-amber-300 px-2 py-0.5 rounded-md">History Report Included</span>
                                                <span className="text-xs bg-amber-500/10 text-amber-300 px-2 py-0.5 rounded-md">Verified</span>
                                            </>
                                        )}
                                    </div>
                                </div>
                            </SummarySection>

                            {/* Auction Schedule Summary */}
                            {isAuction && auctionSchedule.startTime && (
                                <SummarySection title="Auction Schedule" onEdit={() => goToStep(4)}>
                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                                        <SummaryField label="Start Time" value={new Date(auctionSchedule.startTime).toLocaleString('en-GB')} />
                                        <SummaryField label="End Time" value={addHours(auctionSchedule.startTime, 24)} />
                                        <SummaryField label="Duration" value="24 hours" />
                                        <SummaryField label="Reserve Price" value={formatPrice(parseFloat(auctionSchedule.reservePrice)) as string} />
                                        <SummaryField label="Opening Bid (70%)" value={formatPrice(platformOpeningBid) as string} />
                                        <SummaryField label="Min. Increment" value={formatPrice(parseFloat(auctionSchedule.minIncrement || '0')) as string} />
                                    </div>
                                </SummarySection>
                            )}

                            {submitError && (existingListingGuidance ? (
                                <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 sm:p-5 space-y-3">
                                    <div className="flex items-start gap-3">
                                        <Info size={20} className="mt-0.5 shrink-0 text-amber-400" />
                                        <div>
                                            <p className="font-bold text-[var(--text-primary)]">{existingListingGuidance.heading}</p>
                                            <p className="text-sm text-amber-400 mt-0.5">Current status: {existingListingGuidance.status}</p>
                                        </div>
                                    </div>
                                    <p className="text-sm text-[var(--text-primary)]">{existingListingGuidance.explanation}</p>
                                    <p className="text-sm font-bold text-[var(--text-primary)]">How to continue:</p>
                                    <ol className="list-decimal pl-5 space-y-2 text-sm text-[var(--text-secondary)]">
                                        {existingListingGuidance.steps.map((step, index) => <li key={index} className="pl-1">{step}</li>)}
                                    </ol>
                                    <div className="flex flex-col sm:flex-row gap-2 pt-2">
                                        <Link href={existingListingGuidance.href} className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-lg bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-white font-bold text-sm">
                                            {existingListingGuidance.actionLabel} <ArrowRight size={16} />
                                        </Link>
                                        {existingListingGuidance.extraHref && (
                                            <Link href={existingListingGuidance.extraHref} className="inline-flex items-center justify-center min-h-[44px] rounded-lg border border-[var(--border-default)] px-4 py-2 text-[var(--text-primary)] font-bold text-sm hover:bg-[var(--bg-input)]">
                                                {existingListingGuidance.extraActionLabel}
                                            </Link>
                                        )}
                                    </div>
                                    <p className="text-xs text-[var(--text-muted)]">Your existing vehicle record is safe. Do not upload a duplicate or pay a second listing fee to start over.</p>
                                </div>
                            ) : (
                                <div role="alert" className="bg-red-500/10 border border-red-500/50 rounded-lg p-4">
                                    <p className="text-red-400 text-sm">{submitError}</p>
                                </div>
                            ))}
                        </div>
                    )}

                    {/* Navigation */}
                    <div className="sticky bottom-2 z-20 mt-10 p-3 sm:p-4 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)]/95 backdrop-blur-lg shadow-xl">
                        {stepValidationMessage && (() => {
                            const validationError = getStepValidationError()
                            if (!validationError) return null
                            const missing = firstInvalidField()
                            return (
                                <div role="alert" className="mb-3 flex flex-col gap-2 border-l-2 border-red-500 pl-3">
                                    <p className="text-sm font-semibold text-red-400">
                                        {missing && validationError.startsWith('Please complete:')
                                            ? `Please complete: ${missing.label}`
                                            : validationError}
                                    </p>
                                    {missing && (
                                        <>
                                            <p className="text-xs text-[var(--text-secondary)]">{fieldReasons[missing.field] ?? "Please complete this field to continue."}</p>
                                            <button type="button" className={buttonVariants({ variant: "outline", size: "sm", className: "self-start" })}
                                                onClick={() => focusMissingField(missing.field)}>Go to missing field</button>
                                        </>
                                    )}
                                </div>
                            )
                        })()}
                        <div className="flex justify-between gap-3">
                        {currentStep > 1
                            ? <Button variant="outline" onClick={handleBack} className="px-7 hover:bg-primary/5 dark:hover:bg-white/10"><ArrowLeft className="mr-2 h-4 w-4" /> Back</Button>
                            : <div />
                        }
                        {currentStep < totalSteps
                            ? <Button onClick={handleNext} className="px-7 shadow-neon">Next Step <ArrowRight className="ml-2 h-4 w-4" /></Button>
                            : <Button onClick={handleSubmit} disabled={isSubmitting}
                                className="px-7 bg-emerald-600 hover:bg-emerald-700 border-none shadow-[0_0_20px_rgba(16,185,129,0.4)] disabled:opacity-50">
                                {isSubmitting ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />{editId ? 'Saving...' : 'Publishing...'}</> : <>{editId ? 'Save Changes' : 'Publish'} <CheckCircle className="ml-2 h-4 w-4" /></>}
                            </Button>
                        }
                        </div>
                    </div>
                </div>
            </div>
        </div >
    )
}

// ─── Review helper components ─────────────────────────────────────────────────

function SummarySection({ title, onEdit, children }: { title: string; onEdit: () => void; children: React.ReactNode }) {
    return (
        <div className="space-y-3">
            <div className="flex items-center justify-between">
                <h3 className="font-bold">{title}</h3>
                <button type="button" onClick={onEdit} className={buttonVariants({ variant: "outline", size: "sm" })}>
                    <Edit size={12} /> Edit
                </button>
            </div>
            <div className="glass-card p-5">{children}</div>
        </div>
    )
}

function SummaryField({ label, value, mono = false }: { label: string; value: string | number | undefined; mono?: boolean }) {
    if (!value) return null
    return (
        <div>
            <p className="text-[10px] text-[var(--text-muted)] uppercase mb-0.5">{label}</p>
            <p className={`text-[var(--text-primary)] font-medium text-sm ${mono ? "font-mono tracking-wide" : ""}`}>{value}</p>
        </div>
    )
}
