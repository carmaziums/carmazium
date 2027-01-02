"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import Image from "next/image"
import {
    X, Loader2, Save, AlertCircle, CheckCircle2, Circle, CircleDot,
    Tag, Fingerprint, Wrench, History as HistoryIcon, ShieldCheck,
    MapPinned, Truck, Layers, Gavel, ImageIcon, AlignLeft,
    Star, SlidersHorizontal, RotateCcw, ArrowLeft, ArrowRight,
    GripVertical, Move, Sparkles,
} from "lucide-react"
import { getAdminListing, updateListingAsAdmin } from "@/lib/adminApi"
import { SellerFaultDeclaration } from '@/components/listing/SellerFaultDeclaration'
import { faultDeclarationError } from '@/lib/sellerFaultDeclaration'
import { aiGenerateDescription } from "@/lib/aiApi"
import { uploadImage } from "@/lib/supabase"
import { prepareImageForUpload } from "@/lib/vehiclePhotoCompression"
import {
    encodeVehicleImagePresentation,
    parseVehicleImagePresentation,
    type VehicleImageFit,
} from "@/lib/vehicleImagePresentation"

const FUEL_TYPES = ['PETROL', 'DIESEL', 'ELECTRIC', 'HYBRID', 'PLUGIN_HYBRID', 'LPG', 'HYDROGEN_CELL', 'BI_FUEL', 'NATURAL_GAS', 'PETROL_HYBRID', 'DIESEL_HYBRID', 'PETROL_PLUGIN_HYBRID', 'DIESEL_PLUGIN_HYBRID', 'UNLISTED']
const TRANSMISSIONS = ['MANUAL', 'AUTOMATIC', 'SEMI_AUTOMATIC', 'CVT']
const BODY_TYPES = ['SEDAN', 'SUV', 'HATCHBACK', 'COUPE', 'CONVERTIBLE', 'ESTATE', 'CROSSOVER', 'SPORTS_CAR', 'MINIVAN', 'PICKUP_TRUCK', 'STATION_WAGON', 'MPV', 'VAN', 'CARAVAN', 'CAMPERVAN', 'MOTORHOME', 'HGV_TRACTOR_UNIT', 'HGV_BOX', 'HGV_CURTAIN_SIDER', 'HGV_FLATBED', 'HGV_TIPPER', 'HGV_DROPSIDE', 'HGV_TANKER', 'HGV_REFRIGERATED', 'HGV_CAR_TRANSPORTER']
const CONDITIONS = ['EXCELLENT', 'GOOD', 'FAIR', 'POOR', 'CAT_S', 'CAT_N', 'CAT_C', 'CAT_D']
const WRITE_OFF_CATEGORIES = ['NONE', 'CAT_S', 'CAT_N', 'CAT_A', 'CAT_B']
const VEHICLE_TYPES = ['CAR', 'HGV', 'MOTORCYCLE']
const EURO_STANDARDS = ['EURO_4', 'EURO_5', 'EURO_6', 'EURO_6D']
const LISTING_TYPES = ['CLASSIFIED', 'AUCTION']
const BADGE_TIERS = ['FREE', 'BASIC', 'STANDARD', 'PREMIUM']

const EDIT_NUMERIC_FIELDS = [
    'price', 'priceMin', 'priceMax', 'year', 'mileage', 'doors', 'seats',
    'engineSize', 'bhp', 'torqueNm', 'topSpeedMph', 'zeroTo60Mph', 'combinedMpg', 'extraUrbanMpg',
    'numberOfKeys', 'co2Emissions', 'deliveryPricePerMile', 'deliveryMaxMiles',
    'reservePrice', 'startingBid', 'minIncrement', 'buyItNowPrice',
]
const EDIT_BOOLEAN_FIELDS = [
    'ulezCompliant', 'stolenRecovered', 'hasOutstandingFinance', 'isLegalRegisteredKeeper',
    'isDepartedSale', 'markedForExport', 'isImported', 'deliveryAvailable',
]
const EDIT_ARRAY_FIELDS = ['features', 'videoUrls']

const STATUS_STYLES: Record<string, string> = {
    ACTIVE: "bg-emerald-500/10 text-emerald-400 border-emerald-500/25",
    PENDING_REVIEW: "bg-amber-500/10 text-amber-400 border-amber-500/25",
    REJECTED: "bg-red-500/10 text-red-400 border-red-500/25",
    DRAFT: "bg-gray-500/10 text-[var(--text-muted)] border-gray-500/25",
    SOLD: "bg-blue-500/10 text-blue-400 border-blue-500/25",
    OFFER_ACCEPTED: "bg-sky-500/10 text-sky-400 border-sky-500/25",
    WITHDRAWN: "bg-gray-500/10 text-[var(--text-muted)] border-gray-500/25",
}

// Each entry's `fields` is what's compared against the loaded snapshot to
// decide whether that section carries unsaved edits — the tab rail's dot.
const SECTIONS = [
    { key: 'core', label: 'Core', icon: Tag, fields: ['title', 'price', 'priceMin', 'priceMax'] },
    { key: 'declarations', label: 'Seller Declarations', icon: ShieldCheck, fields: ['numberOfKeys', 'serviceHistory', 'mechanicalIssues', 'electricalIssues'] },
    { key: 'identity', label: 'Vehicle Identity', icon: Fingerprint, fields: ['make', 'model', 'variant', 'year', 'mileage', 'vrm', 'vin'] },
    {
        key: 'mechanical', label: 'Mechanical & Body', icon: Wrench, fields: [
            'fuelType', 'transmission', 'bodyType', 'condition', 'color', 'doors', 'seats', 'driveType',
            'engineSize', 'bhp', 'torqueNm', 'topSpeedMph', 'zeroTo60Mph', 'combinedMpg', 'extraUrbanMpg',
            'ulezCompliant', 'euroStandard', 'co2Emissions',
        ],
    },
    {
        key: 'history', label: 'History & Ownership', icon: HistoryIcon, fields: [
            'owners', 'stolenRecovered', 'hasOutstandingFinance',
            'isLegalRegisteredKeeper', 'writeOffCategory', 'isDepartedSale', 'departedRelationship', 'notOwnerRelationship',
        ],
    },
    {
        key: 'dvla', label: 'DVLA-Derived', icon: ShieldCheck, fields: [
            'motStatus', 'taxStatus', 'motExpiryDate', 'taxDueDate', 'markedForExport',
            'monthOfFirstRegistration', 'wheelplan', 'typeApproval',
        ],
    },
    { key: 'meta', label: 'Listing Meta', icon: MapPinned, fields: ['location', 'vehicleType', 'isImported', 'bannerLabel', 'features'] },
    { key: 'delivery', label: 'Delivery', icon: Truck, fields: ['deliveryAvailable', 'deliveryPricePerMile', 'deliveryMaxMiles'] },
    { key: 'typeBadge', label: 'Type & Badge', icon: Layers, fields: ['listingType', 'badgeTier', 'videoUrls'] },
    { key: 'auction', label: 'Auction Schedule', icon: Gavel, fields: ['reservePrice', 'startingBid', 'minIncrement', 'buyItNowPrice', 'startTime'], auctionOnly: true },
    { key: 'photos', label: 'Photos', icon: ImageIcon, fields: [] },
    { key: 'description', label: 'Description', icon: AlignLeft, fields: ['description'] },
] as const

const fieldInputClass = "w-full mt-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-2.5 text-sm placeholder:text-[var(--text-muted)] focus:border-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 transition-colors"

function Field({ label, value, onChange, type = 'text', options, mono, span, disabled = false }: {
    label: string
    value: string
    onChange: (v: string) => void
    type?: 'text' | 'number' | 'select' | 'boolean' | 'textarea' | 'datetime-local'
    options?: readonly string[]
    mono?: boolean
    span?: boolean
    disabled?: boolean
}) {
    const fieldId = React.useId()
    return (
        <div className={span ? "col-span-2 md:col-span-3" : undefined}>
            <label htmlFor={fieldId} className="text-[10px] uppercase tracking-widest text-[var(--text-muted)] font-bold">{label}</label>
            {type === 'select' ? (
                <select id={fieldId} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={`${fieldInputClass} disabled:cursor-not-allowed disabled:opacity-60`}>
                    <option value="">—</option>
                    {value && !options?.includes(value) && <option value={value}>{value.replaceAll('_', ' ')} (legacy)</option>}
                    {options?.map(v => <option key={v} value={v}>{v === 'CLASSIFIED' ? 'Retail' : v.startsWith('CAT_') && label === 'Condition' ? `${v.replace('_', ' ')} (legacy condition — review Write-Off Category)` : v.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase())}</option>)}
                </select>
            ) : type === 'boolean' ? (
                <select id={fieldId} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={`${fieldInputClass} disabled:cursor-not-allowed disabled:opacity-60`}>
                    <option value="">—</option>
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                </select>
            ) : type === 'textarea' ? (
                <textarea id={fieldId} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} rows={8} className={`${fieldInputClass} resize-y disabled:cursor-not-allowed disabled:opacity-60`} />
            ) : (
                <input
                    id={fieldId}
                    type={type}
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    disabled={disabled}
                    className={`${fieldInputClass} ${mono ? 'font-mono tracking-wider' : ''} disabled:cursor-not-allowed disabled:opacity-60`}
                />
            )}
        </div>
    )
}

function errorMessage(err: unknown, fallback: string): string {
    return err instanceof Error && err.message ? err.message : fallback
}

interface ListingEditModalProps {
    listingId: string | null
    onClose: () => void
    onSaved?: (updated: any) => void
}

export function ListingEditModal({ listingId, onClose, onSaved }: ListingEditModalProps) {
    const [listing, setListing] = React.useState<any | null>(null)
    const [loading, setLoading] = React.useState(false)
    const [loadError, setLoadError] = React.useState<string | null>(null)
    const [editForm, setEditForm] = React.useState<Record<string, string>>({})
    const [originalForm, setOriginalForm] = React.useState<Record<string, string>>({})
    const [editImages, setEditImages] = React.useState<string[]>([])
    const [originalImages, setOriginalImages] = React.useState<string[]>([])
    const [activeSection, setActiveSection] = React.useState<string>('core')
    const [imageUploading, setImageUploading] = React.useState(false)
    const [adjustingImageIndex, setAdjustingImageIndex] = React.useState<number | null>(null)
    const [imageDraft, setImageDraft] = React.useState<{ fit: VehicleImageFit; x: number; y: number; zoom: number }>({ fit: 'cover', x: 50, y: 50, zoom: 1 })
    const [draggingImageIndex, setDraggingImageIndex] = React.useState<number | null>(null)
    const [isPanningImage, setIsPanningImage] = React.useState(false)
    const imageReorderRef = React.useRef<{ pointerId: number; index: number } | null>(null)
    const imagePanRef = React.useRef<{
        pointerId: number
        startClientX: number
        startClientY: number
        startX: number
        startY: number
        zoom: number
        width: number
        height: number
    } | null>(null)
    const [saving, setSaving] = React.useState(false)
    const [error, setError] = React.useState<string | null>(null)
    const [savedMsg, setSavedMsg] = React.useState<string | null>(null)
    const [isGeneratingDescription, setIsGeneratingDescription] = React.useState(false)
    const [descriptionAiError, setDescriptionAiError] = React.useState<string | null>(null)
    const [descriptionAiStatus, setDescriptionAiStatus] = React.useState<string | null>(null)
    const descriptionRequestRef = React.useRef(0)
    const descriptionInFlightRef = React.useRef(false)
    const descriptionListingRef = React.useRef(listingId)
    const currentDescriptionRef = React.useRef('')
    const descriptionSourceRevisionRef = React.useRef(0)
    descriptionListingRef.current = listingId
    const canGenerateDescription = [editForm.make, editForm.model, editForm.year].some(value => Boolean(value?.trim()))

    React.useEffect(() => {
        if (!listingId) return
        const previousOverflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'
        return () => { document.body.style.overflow = previousOverflow }
    }, [listingId])

    React.useEffect(() => {
        if (!listingId) return
        let cancelled = false
        setLoading(true)
        setListing(null)
        setError(null)
        setLoadError(null)
        setSavedMsg(null)
        setDescriptionAiError(null)
        setDescriptionAiStatus(null)
        setIsGeneratingDescription(false)
        descriptionInFlightRef.current = false
        currentDescriptionRef.current = ''
        setActiveSection('core')
        getAdminListing(listingId)
            .then((l) => {
                if (cancelled) return
                setListing(l)
                const str = (v: unknown) => v != null ? String(v) : ''
                const bool = (v: unknown) => v === true ? 'true' : v === false ? 'false' : ''
                const localDatetime = (v: unknown) => {
                    if (!v) return ''
                    const d = new Date(v as string)
                    if (isNaN(d.getTime())) return ''
                    const pad = (n: number) => String(n).padStart(2, '0')
                    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
                }
                const form = {
                    title: l.title || '',
                    price: str(l.price),
                    priceMin: str(l.priceMin),
                    priceMax: str(l.priceMax),
                    description: l.description || '',
                    make: l.make || '',
                    model: l.model || '',
                    variant: l.variant || '',
                    year: str(l.year),
                    mileage: str(l.mileage),
                    vrm: l.vrm || '',
                    vin: l.vin || '',
                    fuelType: l.fuelType || '',
                    transmission: l.transmission || '',
                    bodyType: l.bodyType || '',
                    condition: l.condition || '',
                    color: l.color || '',
                    doors: str(l.doors),
                    seats: str(l.seats),
                    driveType: l.driveType || '',
                    engineSize: str(l.engineSize),
                    bhp: str(l.bhp),
                    torqueNm: str(l.torqueNm),
                    topSpeedMph: str(l.topSpeedMph),
                    zeroTo60Mph: str(l.zeroTo60Mph),
                    combinedMpg: str(l.combinedMpg),
                    extraUrbanMpg: str(l.extraUrbanMpg),
                    ulezCompliant: bool(l.ulezCompliant),
                    euroStandard: l.euroStandard || '',
                    co2Emissions: str(l.co2Emissions),
                    numberOfKeys: str(l.numberOfKeys),
                    serviceHistory: l.serviceHistory || '',
                    mechanicalIssues: l.mechanicalIssues || '',
                    electricalIssues: l.electricalIssues || '',
                    owners: l.owners || '',
                    stolenRecovered: bool(l.stolenRecovered),
                    hasOutstandingFinance: bool(l.hasOutstandingFinance),
                    isLegalRegisteredKeeper: bool(l.isLegalRegisteredKeeper),
                    writeOffCategory: l.writeOffCategory || '',
                    isDepartedSale: bool(l.isDepartedSale),
                    departedRelationship: l.departedRelationship || '',
                    notOwnerRelationship: l.notOwnerRelationship || '',
                    motStatus: l.motStatus || '',
                    taxStatus: l.taxStatus || '',
                    motExpiryDate: l.motExpiryDate || '',
                    taxDueDate: l.taxDueDate || '',
                    markedForExport: bool(l.markedForExport),
                    monthOfFirstRegistration: l.monthOfFirstRegistration || '',
                    wheelplan: l.wheelplan || '',
                    typeApproval: l.typeApproval || '',
                    location: l.location || '',
                    vehicleType: l.vehicleType || '',
                    isImported: bool(l.isImported),
                    bannerLabel: l.bannerLabel || '',
                    features: Array.isArray(l.features) ? l.features.join(', ') : '',
                    deliveryAvailable: bool(l.deliveryAvailable),
                    deliveryPricePerMile: str(l.deliveryPricePerMile),
                    deliveryMaxMiles: str(l.deliveryMaxMiles),
                    listingType: l.type || '',
                    badgeTier: l.badgeTier || '',
                    videoUrls: Array.isArray(l.videoUrls) ? l.videoUrls.join(', ') : '',
                    reservePrice: str(l.auction?.reservePrice),
                    startingBid: str(l.auction?.startingBid),
                    minIncrement: str(l.auction?.minIncrement),
                    buyItNowPrice: str(l.auction?.buyItNowPrice),
                    startTime: localDatetime(l.auction?.startTime),
                }
                currentDescriptionRef.current = form.description
                setEditForm(form)
                setOriginalForm(form)
                if (!form.serviceHistory.trim() || !form.numberOfKeys || faultDeclarationError(form.mechanicalIssues, 'mechanical') || faultDeclarationError(form.electricalIssues, 'electrical')) setActiveSection('declarations')
                const images = Array.isArray(l.images) ? [...l.images] : []
                setEditImages(images)
                setOriginalImages(images)
                setAdjustingImageIndex(null)
            })
            .catch(err => { if (!cancelled) setLoadError(errorMessage(err, 'Failed to load listing')) })
            .finally(() => { if (!cancelled) setLoading(false) })
        return () => {
            cancelled = true
            descriptionRequestRef.current += 1
            descriptionInFlightRef.current = false
        }
    }, [listingId])

    const set = (key: string) => (v: string) => {
        descriptionSourceRevisionRef.current += 1
        if (key === 'description') currentDescriptionRef.current = v
        setEditForm(prev => ({ ...prev, [key]: v }))
    }

    const handleGenerateDescription = async () => {
        if (descriptionInFlightRef.current) return
        if (!listingId || !canGenerateDescription) {
            setDescriptionAiError('Add the vehicle make, model or year in Vehicle Identity first.')
            return
        }

        const requestId = ++descriptionRequestRef.current
        const originalDescription = editForm.description || ''
        const sourceRevision = descriptionSourceRevisionRef.current
        const requestIsCurrent = () => descriptionRequestRef.current === requestId && descriptionListingRef.current === listingId
        descriptionInFlightRef.current = true
        setDescriptionAiError(null)
        setDescriptionAiStatus(null)
        setIsGeneratingDescription(true)
        try {
            const features = (editForm.features || '')
                .split(',')
                .map(v => v.trim())
                .filter(Boolean)

            const result = await aiGenerateDescription({
                make: editForm.make,
                model: editForm.model,
                year: editForm.year,
                mileage: editForm.mileage,
                condition: editForm.condition,
                fuelType: editForm.fuelType,
                transmission: editForm.transmission,
                color: editForm.color,
                features,
                vrm: editForm.vrm,
                motStatus: editForm.motStatus,
                engineSize: editForm.engineSize,
                bodyType: editForm.bodyType,
                serviceHistory: editForm.serviceHistory,
                owners: editForm.owners,
            })

            if (!requestIsCurrent()) return
            if (!result?.text?.trim()) {
                throw new Error('MaziuM returned no description. Your current text has been kept. Please try again.')
            }
            if (currentDescriptionRef.current !== originalDescription) {
                setDescriptionAiStatus('You edited the description while MaziuM was working. Your edits have been kept. Generate again when you are ready.')
                return
            }

            if (descriptionSourceRevisionRef.current !== sourceRevision) {
                setDescriptionAiStatus('You edited the listing details while MaziuM was working. Your edits have been kept. Generate again when you are ready.')
                return
            }

            set('description')(result.text.trim())
            setDescriptionAiStatus('AI description ready. Review the text, then select Save Changes to keep it.')
        } catch (err) {
            if (requestIsCurrent()) setDescriptionAiError(errorMessage(err, 'Failed to generate an AI description. Your current text has been kept. Please try again.'))
        } finally {
            if (requestIsCurrent()) {
                descriptionInFlightRef.current = false
                setIsGeneratingDescription(false)
            }
        }
    }

    const imagesChanged = editImages.length !== originalImages.length || editImages.some((img, i) => img !== originalImages[i])
    const changedFieldKeys = Object.keys(editForm).filter(k => editForm[k] !== originalForm[k])
    const totalChanges = changedFieldKeys.length + (imagesChanged ? 1 : 0)
    const sectionHasChanges = (fields: readonly string[]) => fields.some(f => changedFieldKeys.includes(f))

    const visibleSections = SECTIONS.filter(s => !('auctionOnly' in s) || listing?.type === 'AUCTION' || editForm.listingType === 'AUCTION')

    const handleAddImage = async (file: File) => {
        setImageUploading(true)
        setError(null)
        try {
            const preparedFile = await prepareImageForUpload(file)
            const url = await uploadImage(preparedFile, 'listings', 'admin-edit')
            setEditImages(prev => [...prev, url])
        } catch (err) {
            setError(errorMessage(err, 'Image upload failed'))
        } finally {
            setImageUploading(false)
        }
    }

    const handleRemoveImage = (index: number) => {
        setEditImages(prev => prev.filter((_, i) => i !== index))
        setAdjustingImageIndex(current => current === index ? null : current !== null && current > index ? current - 1 : current)
    }

    const moveImageTo = (from: number, target: number) => {
        if (from === target || from < 0 || target < 0 || from >= editImages.length || target >= editImages.length) return

        setEditImages(prev => {
            const next = [...prev]
            const [image] = next.splice(from, 1)
            next.splice(target, 0, image)
            return next
        })

        setAdjustingImageIndex(current => {
            if (current === null) return current
            if (current === from) return target
            if (from < target && current > from && current <= target) return current - 1
            if (target < from && current >= target && current < from) return current + 1
            return current
        })
    }

    const makeCover = (index: number) => {
        if (index <= 0) return
        moveImageTo(index, 0)
    }

    const moveImage = (index: number, delta: number) => {
        moveImageTo(index, index + delta)
    }

    const beginImageReorder = (index: number, event: React.PointerEvent<HTMLButtonElement>) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return
        event.preventDefault()
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        imageReorderRef.current = { pointerId: event.pointerId, index }
        setDraggingImageIndex(index)
    }

    const handleImageReorderMove = (event: React.PointerEvent<HTMLButtonElement>) => {
        const drag = imageReorderRef.current
        if (!drag || drag.pointerId !== event.pointerId) return

        event.preventDefault()
        const targetCard = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-photo-index]')
        const target = targetCard ? Number(targetCard.dataset.photoIndex) : NaN
        if (!Number.isInteger(target) || target < 0 || target >= editImages.length || target === drag.index) return

        moveImageTo(drag.index, target)
        drag.index = target
        setDraggingImageIndex(target)
    }

    const endImageReorder = (event: React.PointerEvent<HTMLButtonElement>) => {
        const drag = imageReorderRef.current
        if (!drag || drag.pointerId !== event.pointerId) return

        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId)
        }
        imageReorderRef.current = null
        setDraggingImageIndex(null)
    }

    const openImageAdjuster = (index: number) => {
        const image = parseVehicleImagePresentation(editImages[index])
        setImageDraft({ fit: image.fit, x: image.x, y: image.y, zoom: image.zoom })
        setAdjustingImageIndex(index)
    }

    const applyImageAdjustment = () => {
        if (adjustingImageIndex === null) return
        setEditImages(prev => prev.map((image, index) =>
            index === adjustingImageIndex
                ? encodeVehicleImagePresentation(image, imageDraft)
                : image
        ))
    }

    const resetImageAdjustment = () => {
        setImageDraft({ fit: 'cover', x: 50, y: 50, zoom: 1 })
    }

    const beginImagePan = (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return

        const rect = event.currentTarget.getBoundingClientRect()
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        imagePanRef.current = {
            pointerId: event.pointerId,
            startClientX: event.clientX,
            startClientY: event.clientY,
            startX: imageDraft.x,
            startY: imageDraft.y,
            zoom: imageDraft.zoom,
            width: Math.max(rect.width, 1),
            height: Math.max(rect.height, 1),
        }
        setIsPanningImage(true)
    }

    const handleImagePan = (event: React.PointerEvent<HTMLDivElement>) => {
        const pan = imagePanRef.current
        if (!pan || pan.pointerId !== event.pointerId) return

        event.preventDefault()
        const xDelta = ((event.clientX - pan.startClientX) / pan.width) * 100 / Math.max(pan.zoom, 1)
        const yDelta = ((event.clientY - pan.startClientY) / pan.height) * 100 / Math.max(pan.zoom, 1)
        const clamp = (value: number) => Math.min(100, Math.max(0, value))

        setImageDraft(current => ({
            ...current,
            x: clamp(pan.startX - xDelta),
            y: clamp(pan.startY - yDelta),
        }))
    }

    const endImagePan = (event: React.PointerEvent<HTMLDivElement>) => {
        const pan = imagePanRef.current
        if (!pan || pan.pointerId !== event.pointerId) return

        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId)
        }
        imagePanRef.current = null
        setIsPanningImage(false)
    }

    const declarationGaps = [
        ...(!editForm.numberOfKeys?.trim() || !Number.isInteger(Number(editForm.numberOfKeys)) || Number(editForm.numberOfKeys) < 0 || Number(editForm.numberOfKeys) > 10 ? [{ key: 'numberOfKeys', label: 'Number of keys' }] : []),
        ...(!editForm.serviceHistory?.trim() ? [{ key: 'serviceHistory', label: 'Service history' }] : []),
        ...(faultDeclarationError(editForm.mechanicalIssues, 'mechanical') ? [{ key: 'mechanicalIssues', label: 'Mechanical faults' }] : []),
        ...(faultDeclarationError(editForm.electricalIssues, 'electrical') ? [{ key: 'electricalIssues', label: 'Electrical faults' }] : []),
    ]
    const focusDeclaration = (key: string) => {
        setActiveSection('declarations')
        requestAnimationFrame(() => {
            const target = document.getElementById(`admin-declaration-${key}`)
            target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
            const control = target?.querySelector<HTMLElement>('textarea') ?? target?.querySelector<HTMLElement>('input, select, button')
            control?.focus({ preventScroll: true })
        })
    }

    const handleSave = async () => {
        if (!listingId) return
        setError(null)
        setSavedMsg(null)

        // Partial corrections remain saveable, but never save an invalid edited declaration.
        const invalidChange = declarationGaps.find(gap => changedFieldKeys.includes(gap.key))
        if (invalidChange) {
            setError(`Please complete ${invalidChange.label.toLowerCase()} using the seller's confirmed answer.`)
            focusDeclaration(invalidChange.key)
            return
        }

        if (listing?.auction && ['SCHEDULED', 'ACTIVE'].includes(listing.auction.status)) {
            const reservePrice = Number(editForm.reservePrice)
            const buyItNowPrice = editForm.buyItNowPrice.trim() === ''
                ? null
                : Number(editForm.buyItNowPrice)
            if (
                Number.isFinite(reservePrice)
                && buyItNowPrice !== null
                && Number.isFinite(buyItNowPrice)
                && buyItNowPrice < reservePrice
            ) {
                setError('Buy It Now price must be equal to or higher than the reserve price.')
                return
            }
        }

        try {
            setSaving(true)
            const fields: Record<string, unknown> = {}
            // Only submit fields the admin actually changed. Sending the full
            // populated form made an ACTIVE auction look as though its locked
            // starting bid/increment/BIN/timing were being edited whenever an
            // admin only corrected the reserve price.
            for (const key of changedFieldKeys) {
                const value = editForm[key]
                // A blank BIN value explicitly disables Buy It Now on a
                // scheduled auction. Other blank values remain omitted.
                if (value === '') {
                    if (key === 'buyItNowPrice') fields[key] = null
                    continue
                }
                if (key === 'startTime') {
                    fields[key] = new Date(value).toISOString()
                } else if (EDIT_NUMERIC_FIELDS.includes(key)) {
                    fields[key] = Number(value)
                } else if (EDIT_BOOLEAN_FIELDS.includes(key)) {
                    fields[key] = value === 'true'
                } else if (EDIT_ARRAY_FIELDS.includes(key)) {
                    fields[key] = value.split(',').map(s => s.trim()).filter(Boolean)
                } else {
                    fields[key] = value
                }
            }
            if (imagesChanged) fields.images = editImages

            if (Object.keys(fields).length === 0) {
                setSavedMsg('No changes to save.')
                return
            }

            const result = await updateListingAsAdmin(listingId, fields)
            const updated = result?.data ?? result
            setListing((prev: any) => ({ ...prev, ...updated }))
            setOriginalForm(editForm)
            setOriginalImages(editImages)
            setSavedMsg(declarationGaps.length ? 'Changes saved. Missing seller declarations still need confirmation before approval.' : 'Changes saved. Return to moderation to approve when all checks are complete.')
            onSaved?.(updated)
        } catch (err) {
            setError(errorMessage(err, 'Failed to save changes'))
        } finally {
            setSaving(false)
        }
    }

    if (!listingId) return null
    if (typeof document === "undefined") return null

    const active = SECTIONS.find(s => s.key === activeSection) ?? SECTIONS[0]

    return createPortal(
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 md:p-8 bg-black/70 backdrop-blur-md" onClick={onClose}>
            <div
                role="dialog" aria-modal="true" aria-label="Edit listing details"
                className="w-full max-w-6xl h-full max-h-[94vh] md:max-h-[90vh] bg-[var(--bg-card)] border border-[var(--border-default)] rounded-2xl shadow-2xl flex flex-col overflow-hidden"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div className="shrink-0 flex items-center gap-4 p-4 md:p-5 border-b border-[var(--border-default)]">
                    <div className="w-12 h-12 rounded-lg overflow-hidden bg-[var(--bg-input)] border border-[var(--border-default)] shrink-0 flex items-center justify-center">
                        {listing?.images?.[0] ? (
                            <Image src={parseVehicleImagePresentation(listing.images[0]).src} alt="" width={48} height={48} className="w-full h-full object-cover" />
                        ) : (
                            <ImageIcon size={18} className="text-[var(--text-muted)]" />
                        )}
                    </div>
                    <div className="min-w-0 flex-1">
                        <h3 className="text-base font-black tracking-tight truncate">{listing?.title || 'Edit Listing'}</h3>
                        <div className="flex items-center gap-2 mt-0.5">
                            {listing?.status && (
                                <span className={`text-[10px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded border ${STATUS_STYLES[listing.status] || STATUS_STYLES.DRAFT}`}>
                                    {listing.status.replace('_', ' ')}
                                </span>
                            )}
                            {listing?.vrm && <span className="text-xs font-mono text-[var(--text-muted)] tracking-wider">{listing.vrm}</span>}
                        </div>
                    </div>
                    {totalChanges > 0 && (
                        <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-bold text-primary bg-primary/10 border border-primary/25 rounded-full px-3 py-1 shrink-0">
                            <CircleDot size={12} /> {totalChanges} unsaved {totalChanges === 1 ? 'change' : 'changes'}
                        </span>
                    )}
                    <button
                        onClick={onClose}
                        aria-label="Close"
                        className="shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg p-1.5 hover:bg-[var(--bg-input)] focus-visible:ring-2 focus-visible:ring-primary/40 outline-none transition-colors cursor-pointer"
                    >
                        <X size={20} />
                    </button>
                </div>

                {loading && !listing && (
                    <div className="flex-1 flex justify-center items-center"><Loader2 className="animate-spin text-primary" size={28} /></div>
                )}
                {loadError && (
                    <div className="p-5">
                        <div className="flex items-center gap-2 p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
                            <AlertCircle size={16} className="shrink-0" /> {loadError}
                        </div>
                    </div>
                )}

                {listing && (
                    <>
                        {/* Mobile section tabs */}
                        <div className="md:hidden shrink-0 flex gap-1.5 overflow-x-auto px-4 py-2.5 border-b border-[var(--border-default)] scrollbar-hide">
                            {visibleSections.map((s) => {
                                const hasChanges = sectionHasChanges(s.fields) || (s.key === 'photos' && imagesChanged)
                                const isActive = s.key === activeSection
                                return (
                                    <button
                                        key={s.key}
                                        type="button"
                                        onClick={() => setActiveSection(s.key)}
                                        className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${isActive ? 'bg-primary text-white' : 'bg-[var(--bg-input)] text-[var(--text-muted)]'}`}
                                    >
                                        {s.label}
                                        {hasChanges && <CircleDot size={10} className={isActive ? 'text-white' : 'text-primary'} />}
                                    </button>
                                )
                            })}
                        </div>

                        <div className="flex-1 flex overflow-hidden">
                            {/* Section rail — desktop */}
                            <nav className="hidden md:block w-60 shrink-0 border-r border-[var(--border-default)] overflow-y-auto p-3">
                                {visibleSections.map((s) => {
                                    const Icon = s.icon
                                    const hasChanges = sectionHasChanges(s.fields) || (s.key === 'photos' && imagesChanged)
                                    const isActive = s.key === activeSection
                                    return (
                                        <button
                                            key={s.key}
                                            type="button"
                                            onClick={() => setActiveSection(s.key)}
                                            className={`w-full flex items-center gap-2.5 pl-3 pr-2.5 py-2.5 rounded-lg text-sm font-semibold text-left mb-0.5 border-l-2 transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 outline-none cursor-pointer ${
                                                isActive
                                                    ? 'border-primary bg-primary/10 text-primary'
                                                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)] hover:bg-[var(--bg-input)]'
                                            }`}
                                        >
                                            <Icon size={15} className="shrink-0" />
                                            <span className="flex-1 truncate">{s.label}</span>
                                            {hasChanges ? (
                                                <CircleDot size={10} className="text-primary shrink-0" />
                                            ) : (
                                                <Circle size={10} className="text-[var(--text-faint)] shrink-0" />
                                            )}
                                        </button>
                                    )
                                })}
                            </nav>

                            {/* Active section content */}
                            <div className="flex-1 min-w-0 overflow-y-auto p-5 md:p-6">
                                {error && (
                                    <div className="flex items-center gap-2 p-3 mb-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
                                        <AlertCircle size={16} className="shrink-0" /> {error}
                                    </div>
                                )}
                                {savedMsg && (
                                    <div className="flex items-center gap-2 p-3 mb-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-sm">
                                        <CheckCircle2 size={16} className="shrink-0" /> {savedMsg}
                                    </div>
                                )}

                                {declarationGaps.length > 0 && (
                                    <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm" role="status">
                                        <p className="font-semibold">Seller answers needed before approval</p>
                                        <p className="mt-1 text-xs">Ask the seller before entering these answers. Saving other corrections does not approve the listing.</p>
                                        <div className="mt-2 flex flex-wrap gap-2">
                                            {declarationGaps.map(gap => <button key={gap.key} type="button" onClick={() => focusDeclaration(gap.key)} className="rounded-lg border border-amber-500/40 px-3 py-2 text-xs font-semibold">{gap.label}</button>)}
                                        </div>
                                    </div>
                                )}
                                <h4 className="text-xs font-black uppercase tracking-widest text-[var(--text-muted)] mb-4 flex items-center gap-2">
                                    <active.icon size={14} className="text-primary" /> {active.label}
                                </h4>

                                {active.key === 'core' && (
                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                                        <Field label="Title" value={editForm.title} onChange={set('title')} span />
                                        <Field label={editForm.listingType === 'AUCTION' ? 'Listing valuation (£) — not the bidding price' : 'Retail asking price (£)'} value={editForm.price} onChange={set('price')} type="number" />
                                        {editForm.listingType === 'AUCTION' && <p className="col-span-full text-xs text-[var(--text-muted)]">Auction Starting Bid, Reserve and Buy It Now are separate settings in the Auction Schedule section. Editing this valuation does not change live bidding terms.</p>}
                                        <Field label="Min Offer Price (£)" value={editForm.priceMin} onChange={set('priceMin')} type="number" />
                                        <Field label="Max Offer Price (£)" value={editForm.priceMax} onChange={set('priceMax')} type="number" />
                                    </div>
                                )}

                                {active.key === 'identity' && (
                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                                        <Field label="Make" value={editForm.make} onChange={set('make')} />
                                        <Field label="Model" value={editForm.model} onChange={set('model')} />
                                        <Field label="Variant / Trim" value={editForm.variant} onChange={set('variant')} />
                                        <Field label="Year" value={editForm.year} onChange={set('year')} type="number" />
                                        <Field label="Mileage" value={editForm.mileage} onChange={set('mileage')} type="number" />
                                        <Field label="VRM" value={editForm.vrm} onChange={set('vrm')} mono />
                                        <Field label="VIN" value={editForm.vin} onChange={set('vin')} mono />
                                    </div>
                                )}

                                {active.key === 'mechanical' && (
                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                                        <Field label="Fuel" value={editForm.fuelType} onChange={set('fuelType')} type="select" options={FUEL_TYPES} />
                                        <Field label="Transmission" value={editForm.transmission} onChange={set('transmission')} type="select" options={TRANSMISSIONS} />
                                        <Field label="Body Type" value={editForm.bodyType} onChange={set('bodyType')} type="select" options={BODY_TYPES} />
                                        <Field label="Condition" value={editForm.condition} onChange={set('condition')} type="select" options={CONDITIONS} />
                                        <Field label="Colour" value={editForm.color} onChange={set('color')} />
                                        <Field label="Doors" value={editForm.doors} onChange={set('doors')} type="number" />
                                        <Field label="Seats" value={editForm.seats} onChange={set('seats')} type="number" />
                                        <Field label="Drive Type" value={editForm.driveType} onChange={set('driveType')} />
                                        <Field label="Engine Size (cc)" value={editForm.engineSize} onChange={set('engineSize')} type="number" />
                                        <Field label="Power (BHP)" value={editForm.bhp} onChange={set('bhp')} type="number" />
                                        <Field label="Torque (Nm)" value={editForm.torqueNm} onChange={set('torqueNm')} type="number" />
                                        <Field label="Top Speed (mph)" value={editForm.topSpeedMph} onChange={set('topSpeedMph')} type="number" />
                                        <Field label="0-60mph (sec)" value={editForm.zeroTo60Mph} onChange={set('zeroTo60Mph')} type="number" />
                                        <Field label="Combined MPG" value={editForm.combinedMpg} onChange={set('combinedMpg')} type="number" />
                                        <Field label="Extra Urban MPG" value={editForm.extraUrbanMpg} onChange={set('extraUrbanMpg')} type="number" />
                                        <Field label="ULEZ Compliant" value={editForm.ulezCompliant} onChange={set('ulezCompliant')} type="boolean" />
                                        <Field label="Euro Standard" value={editForm.euroStandard} onChange={set('euroStandard')} type="select" options={EURO_STANDARDS} />
                                        <Field label="CO2 (g/km)" value={editForm.co2Emissions} onChange={set('co2Emissions')} type="number" />
                                    </div>
                                )}

                                {active.key === 'declarations' && (
                                    <div className="space-y-4">
                                        <p className="text-sm text-[var(--text-secondary)]">Record only answers confirmed by the seller. Blank means unanswered, not no faults. DVLA/MOT cannot supply these declarations.</p>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                            <div id="admin-declaration-numberOfKeys"><Field label="Number of Keys" value={editForm.numberOfKeys} onChange={set('numberOfKeys')} type="select" options={Array.from({ length: 11 }, (_, i) => String(i))} /></div>
                                            <div id="admin-declaration-serviceHistory"><Field label="Service History" value={editForm.serviceHistory} onChange={set('serviceHistory')} type="select" options={['Full Main Dealer', 'Full Independent', 'Partial', 'None']} /></div>
                                        </div>
                                        <div id="admin-declaration-mechanicalIssues"><SellerFaultDeclaration key={`${listingId}-mechanical`} kind="mechanical" value={editForm.mechanicalIssues || ''} onChange={set('mechanicalIssues')} attempted inputClassName={fieldInputClass} /></div>
                                        <div id="admin-declaration-electricalIssues"><SellerFaultDeclaration key={`${listingId}-electrical`} kind="electrical" value={editForm.electricalIssues || ''} onChange={set('electricalIssues')} attempted inputClassName={fieldInputClass} /></div>
                                    </div>
                                )}

                                {active.key === 'history' && (
                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                                        <Field label="Previous Owners" value={editForm.owners} onChange={set('owners')} />
                                        <Field label="Stolen/Recovered" value={editForm.stolenRecovered} onChange={set('stolenRecovered')} type="boolean" />
                                        <Field label="Outstanding Finance" value={editForm.hasOutstandingFinance} onChange={set('hasOutstandingFinance')} type="boolean" />
                                        <Field label="Seller is Legal Keeper" value={editForm.isLegalRegisteredKeeper} onChange={set('isLegalRegisteredKeeper')} type="boolean" />
                                        <Field label="Write-Off Category" value={editForm.writeOffCategory} onChange={set('writeOffCategory')} type="select" options={WRITE_OFF_CATEGORIES} />
                                        <Field label="Departed/Estate Sale" value={editForm.isDepartedSale} onChange={set('isDepartedSale')} type="boolean" />
                                        <Field label="Departed Relationship" value={editForm.departedRelationship} onChange={set('departedRelationship')} />
                                        <Field label="Not-Owner Relationship" value={editForm.notOwnerRelationship} onChange={set('notOwnerRelationship')} />
                                    </div>
                                )}

                                {active.key === 'dvla' && (
                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                                        <Field label="MOT Status" value={editForm.motStatus} onChange={set('motStatus')} />
                                        <Field label="Tax Status" value={editForm.taxStatus} onChange={set('taxStatus')} />
                                        <Field label="MOT Expiry" value={editForm.motExpiryDate} onChange={set('motExpiryDate')} />
                                        <Field label="Tax Due Date" value={editForm.taxDueDate} onChange={set('taxDueDate')} />
                                        <Field label="Marked for Export" value={editForm.markedForExport} onChange={set('markedForExport')} type="boolean" />
                                        <Field label="First Registered" value={editForm.monthOfFirstRegistration} onChange={set('monthOfFirstRegistration')} />
                                        <Field label="Wheelplan" value={editForm.wheelplan} onChange={set('wheelplan')} />
                                        <Field label="Type Approval" value={editForm.typeApproval} onChange={set('typeApproval')} />
                                    </div>
                                )}

                                {active.key === 'meta' && (
                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                                        <Field label="Location" value={editForm.location} onChange={set('location')} />
                                        <Field label="Vehicle Type" value={editForm.vehicleType} onChange={set('vehicleType')} type="select" options={VEHICLE_TYPES} />
                                        <Field label="Imported" value={editForm.isImported} onChange={set('isImported')} type="boolean" />
                                        <Field label="Banner Label" value={editForm.bannerLabel} onChange={set('bannerLabel')} />
                                        <Field label="Features (comma-separated)" value={editForm.features} onChange={set('features')} span />
                                    </div>
                                )}

                                {active.key === 'delivery' && (
                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                                        <Field label="Delivery Available" value={editForm.deliveryAvailable} onChange={set('deliveryAvailable')} type="boolean" />
                                        <Field label="Price per Mile (£)" value={editForm.deliveryPricePerMile} onChange={set('deliveryPricePerMile')} type="number" />
                                        <Field label="Max Miles" value={editForm.deliveryMaxMiles} onChange={set('deliveryMaxMiles')} type="number" />
                                    </div>
                                )}

                                {active.key === 'typeBadge' && (
                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                                        <Field label="Listing Type" value={editForm.listingType} onChange={set('listingType')} type="select" options={LISTING_TYPES} />
                                        <Field label="Badge Tier" value={editForm.badgeTier} onChange={set('badgeTier')} type="select" options={BADGE_TIERS} />
                                        <Field label="Video URLs (comma-separated)" value={editForm.videoUrls} onChange={set('videoUrls')} span />
                                    </div>
                                )}

                                {active.key === 'auction' && (
                                    <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                                        {(!listing.auction || listing.auction.status !== 'SCHEDULED') && (
                                            <p className="col-span-2 md:col-span-3 text-xs text-[var(--text-muted)] bg-[var(--bg-input)] border border-[var(--border-default)] rounded-lg px-3 py-2.5">
                                                {!listing.auction
                                                    ? 'No auction has been scheduled for this listing yet.'
                                                    : listing.auction.status === 'ACTIVE'
                                                        ? 'Auction is ACTIVE — the reserve price can still be corrected. Starting bid, increment, Buy It Now and timing are locked.'
                                                        : `Auction is ${listing.auction.status} — auction pricing and timing are locked.`}
                                            </p>
                                        )}
                                        <Field
                                            label="Reserve Price (£)"
                                            value={editForm.reservePrice}
                                            onChange={set('reservePrice')}
                                            type="number"
                                            disabled={!listing.auction || !['SCHEDULED', 'ACTIVE'].includes(listing.auction.status)}
                                        />
                                        <Field label="Starting Bid (£)" value={editForm.startingBid} onChange={set('startingBid')} type="number" disabled={listing.auction?.status !== 'SCHEDULED'} />
                                        <Field label="Min Increment (£)" value={editForm.minIncrement} onChange={set('minIncrement')} type="number" disabled={listing.auction?.status !== 'SCHEDULED'} />
                                        <Field label="Buy It Now (£)" value={editForm.buyItNowPrice} onChange={set('buyItNowPrice')} type="number" disabled={listing.auction?.status !== 'SCHEDULED'} />
                                        <Field label="Start Time" value={editForm.startTime} onChange={set('startTime')} type="datetime-local" disabled={listing.auction?.status !== 'SCHEDULED'} />
                                        <p className="col-span-2 md:col-span-3 text-[11px] text-[var(--text-muted)]">
                                            Buy It Now is optional. When set, it must be equal to or higher than the reserve price. Clear it to disable Buy It Now on a scheduled auction.
                                        </p>
                                    </div>
                                )}

                                {active.key === 'photos' && (
                                    <div className="space-y-5">
                                        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-4">
                                            <p className="text-sm font-bold">Photo presentation</p>
                                            <p className="mt-1 text-xs text-[var(--text-muted)]">Photo 1 is the public cover. Drag photo cards into the order you want, choose a different cover, or adjust how any photo sits inside listing frames. In the adjuster, drag the photo itself to reposition it. The stored image itself is not recompressed or cropped.</p>
                                        </div>

                                        {adjustingImageIndex !== null && editImages[adjustingImageIndex] && (() => {
                                            const source = parseVehicleImagePresentation(editImages[adjustingImageIndex]).src
                                            return (
                                                <div className="grid gap-5 rounded-2xl border border-primary/25 bg-primary/5 p-4 md:grid-cols-[minmax(280px,1.1fr)_minmax(260px,0.9fr)]">
                                                    <div>
                                                        <div className="mb-2 flex items-center justify-between gap-3">
                                                            <p className="text-xs font-black uppercase tracking-widest">Adjust photo {adjustingImageIndex + 1}</p>
                                                            {adjustingImageIndex === 0 && <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 py-1 text-[10px] font-bold text-white"><Star size={10} fill="currentColor" /> Cover</span>}
                                                        </div>
                                                        <div
                                                            className={`relative aspect-[4/3] overflow-hidden rounded-xl border border-[var(--border-default)] bg-black/10 select-none ${isPanningImage ? 'cursor-grabbing ring-2 ring-primary/50' : 'cursor-grab'}`}
                                                            style={{ touchAction: 'none' }}
                                                            onPointerDown={beginImagePan}
                                                            onPointerMove={handleImagePan}
                                                            onPointerUp={endImagePan}
                                                            onPointerCancel={endImagePan}
                                                            aria-label="Drag photo to reposition it inside the frame"
                                                        >
                                                            <img
                                                                src={source}
                                                                alt={`Vehicle photo ${adjustingImageIndex + 1} preview`}
                                                                draggable={false}
                                                                className="pointer-events-none h-full w-full select-none transition-transform duration-150"
                                                                style={{
                                                                    objectFit: imageDraft.fit,
                                                                    objectPosition: `${imageDraft.x}% ${imageDraft.y}%`,
                                                                    transform: `scale(${imageDraft.zoom})`,
                                                                    transformOrigin: `${imageDraft.x}% ${imageDraft.y}%`,
                                                                }}
                                                            />
                                                            <span className="pointer-events-none absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/70 px-3 py-1.5 text-[10px] font-bold text-white shadow-lg">
                                                                <Move size={12} /> Drag photo to reposition
                                                            </span>
                                                        </div>
                                                    </div>
                                                    <div className="space-y-4">
                                                        <div>
                                                            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">Frame</p>
                                                            <div className="flex gap-2">
                                                                <button type="button" onClick={() => setImageDraft(v => ({ ...v, fit: 'cover' }))} className={`rounded-lg border px-3 py-2 text-xs font-bold ${imageDraft.fit === 'cover' ? 'border-primary bg-primary/15 text-primary' : 'border-[var(--border-default)]'}`}>Fill frame</button>
                                                                <button type="button" onClick={() => setImageDraft(v => ({ ...v, fit: 'contain' }))} className={`rounded-lg border px-3 py-2 text-xs font-bold ${imageDraft.fit === 'contain' ? 'border-primary bg-primary/15 text-primary' : 'border-[var(--border-default)]'}`}>Show full photo</button>
                                                            </div>
                                                        </div>
                                                        {([
                                                            ['Zoom', 'zoom', 1, 2.5, 0.05, `${Math.round(imageDraft.zoom * 100)}%`],
                                                            ['Move left / right', 'x', 0, 100, 1, `${Math.round(imageDraft.x)}%`],
                                                            ['Move up / down', 'y', 0, 100, 1, `${Math.round(imageDraft.y)}%`],
                                                        ] as const).map(([label, key, min, max, step, valueLabel]) => (
                                                            <label key={key} className="block">
                                                                <span className="mb-2 flex items-center justify-between gap-3 text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]"><span>{label}</span><span>{valueLabel}</span></span>
                                                                <input type="range" min={min} max={max} step={step} value={imageDraft[key]} onChange={(e) => setImageDraft(v => ({ ...v, [key]: Number(e.target.value) }))} className="w-full accent-[var(--primary)]" />
                                                            </label>
                                                        ))}
                                                        <div className="flex flex-wrap gap-2 pt-1">
                                                            <button type="button" onClick={applyImageAdjustment} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-white"><Save size={13} /> Apply placement</button>
                                                            <button type="button" onClick={resetImageAdjustment} className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-default)] px-3 py-2 text-xs font-bold"><RotateCcw size={13} /> Reset</button>
                                                            <button type="button" onClick={() => setAdjustingImageIndex(null)} className="rounded-lg border border-[var(--border-default)] px-3 py-2 text-xs font-bold">Close</button>
                                                        </div>
                                                    </div>
                                                </div>
                                            )
                                        })()}

                                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                                            {editImages.map((img, i) => {
                                                const presentation = parseVehicleImagePresentation(img)
                                                return (
                                                    <div
                                                        key={presentation.src}
                                                        data-photo-index={i}
                                                        className={`group overflow-hidden rounded-xl border bg-[var(--bg-input)] transition-all ${draggingImageIndex === i ? 'border-primary opacity-75 ring-2 ring-primary/40 shadow-lg' : 'border-[var(--border-default)]'}`}
                                                    >
                                                        <div className="relative aspect-[4/3] overflow-hidden bg-black/10">
                                                            <Image
                                                                src={presentation.src}
                                                                alt={`Vehicle photo ${i + 1}`}
                                                                fill
                                                                sizes="(max-width: 768px) 50vw, 240px"
                                                                className="transition-transform duration-150"
                                                                style={{ objectFit: presentation.fit, objectPosition: `${presentation.x}% ${presentation.y}%`, transform: `scale(${presentation.zoom})`, transformOrigin: `${presentation.x}% ${presentation.y}%` }}
                                                            />
                                                            <span className="absolute left-2 top-2 rounded bg-black/65 px-2 py-1 text-[10px] font-bold text-white">#{i + 1}</span>
                                                            {i === 0 && <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 py-1 text-[10px] font-bold text-white"><Star size={10} fill="currentColor" /> Cover</span>}
                                                            <button
                                                                type="button"
                                                                aria-label={`Drag photo ${i + 1} to reorder`}
                                                                title="Drag to reorder"
                                                                onPointerDown={(event) => beginImageReorder(i, event)}
                                                                onPointerMove={handleImageReorderMove}
                                                                onPointerUp={endImageReorder}
                                                                onPointerCancel={endImageReorder}
                                                                className="absolute bottom-2 left-1/2 inline-flex -translate-x-1/2 cursor-grab touch-none items-center gap-1 rounded-full bg-black/70 px-2.5 py-1.5 text-[10px] font-bold text-white shadow-md active:cursor-grabbing"
                                                                style={{ touchAction: 'none' }}
                                                            >
                                                                <GripVertical size={12} /> Drag
                                                            </button>
                                                        </div>
                                                        <div className="grid grid-cols-2 gap-1.5 p-2">
                                                            {i !== 0 ? <button type="button" onClick={() => makeCover(i)} className="col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-amber-500/10 px-2 py-1.5 text-[10px] font-bold text-amber-500 hover:bg-amber-500/20"><Star size={11} /> Make cover</button> : <span className="col-span-2 py-1.5 text-center text-[10px] font-bold text-[var(--text-muted)]">Primary listing photo</span>}
                                                            <button type="button" onClick={() => openImageAdjuster(i)} className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-default)] px-2 py-1.5 text-[10px] font-bold hover:border-primary/40"><SlidersHorizontal size={11} /> Adjust</button>
                                                            <button type="button" onClick={() => handleRemoveImage(i)} className="inline-flex items-center justify-center gap-1 rounded-lg border border-red-500/30 px-2 py-1.5 text-[10px] font-bold text-red-400 hover:bg-red-500/10"><X size={11} /> Remove</button>
                                                            <button type="button" disabled={i === 0} onClick={() => moveImage(i, -1)} className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-default)] px-2 py-1.5 text-[10px] font-bold disabled:opacity-30"><ArrowLeft size={11} /> Earlier</button>
                                                            <button type="button" disabled={i === editImages.length - 1} onClick={() => moveImage(i, 1)} className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-default)] px-2 py-1.5 text-[10px] font-bold disabled:opacity-30">Later <ArrowRight size={11} /></button>
                                                        </div>
                                                    </div>
                                                )
                                            })}
                                            <label className="aspect-[4/3] rounded-xl border border-dashed border-[var(--border-default)] flex flex-col items-center justify-center cursor-pointer hover:border-primary/40 transition-colors">
                                                {imageUploading ? <Loader2 size={18} className="animate-spin text-[var(--text-muted)]" /> : <><span className="text-2xl text-[var(--text-muted)]">+</span><span className="mt-1 text-[10px] font-bold text-[var(--text-muted)]">Add photo</span></>}
                                                <input
                                                    type="file"
                                                    accept="image/*"
                                                    className="hidden"
                                                    disabled={imageUploading}
                                                    onChange={(e) => {
                                                        const file = e.target.files?.[0]
                                                        if (file) handleAddImage(file)
                                                        e.target.value = ''
                                                    }}
                                                />
                                            </label>
                                        </div>
                                    </div>
                                )}

                                {active.key === 'description' && (
                                    <div className="space-y-4">
                                        <Field label="Description" value={editForm.description} onChange={set('description')} type="textarea" />

                                        <div className="rounded-xl border border-indigo-500/25 bg-gradient-to-r from-indigo-500/10 to-violet-500/10 p-4">
                                            <div className="flex items-start gap-3">
                                                <div className="mt-0.5 rounded-lg bg-indigo-500/15 p-2 text-indigo-400">
                                                    {isGeneratingDescription
                                                        ? <Loader2 size={18} className="animate-spin" />
                                                        : <Sparkles size={18} />}
                                                </div>
                                                <div className="min-w-0 flex-1">
                                                    <p className="text-sm font-black text-[var(--text-primary)]">AI Description</p>
                                                    <p className="mt-1 text-xs leading-5 text-[var(--text-muted)]">
                                                        Generate a professional vehicle description from the listing details already entered.
                                                    </p>

                                                    <button
                                                        type="button"
                                                        onClick={handleGenerateDescription}
                                                        data-testid="admin-mazium-description"
                                                        disabled={isGeneratingDescription || !canGenerateDescription}
                                                        aria-busy={isGeneratingDescription}
                                                        aria-describedby="admin-description-feedback"
                                                        className="mt-3 inline-flex w-full min-w-0 sm:w-auto items-center justify-center gap-2 whitespace-normal rounded-lg border border-indigo-600 bg-indigo-600 px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:border-indigo-400 dark:bg-indigo-400 dark:text-slate-950 dark:hover:bg-indigo-300 disabled:cursor-not-allowed disabled:border-slate-500 disabled:bg-slate-100 disabled:text-slate-900 disabled:opacity-100 dark:disabled:border-slate-400 dark:disabled:bg-slate-800 dark:disabled:text-slate-100"
                                                    >
                                                        {isGeneratingDescription
                                                            ? <Loader2 size={14} className="animate-spin" />
                                                            : <Sparkles size={14} />}
                                                        {isGeneratingDescription
                                                            ? 'Generating...'
                                                            : editForm.description.trim()
                                                                ? 'Replace with AI Description'
                                                                : 'Generate AI Description'}
                                                    </button>

                                                    <div id="admin-description-feedback" className="mt-2 text-xs leading-5">
                                                        {!canGenerateDescription && (
                                                            <p className="text-[var(--text-secondary)]">Add the vehicle make, model or year in Vehicle Identity to enable MaziuM.</p>
                                                        )}
                                                        {isGeneratingDescription && (
                                                            <p role="status" className="text-[var(--text-secondary)]">MaziuM is drafting your description. This may take a few seconds.</p>
                                                        )}
                                                        {descriptionAiError && (
                                                            <p role="alert" className="font-medium text-red-700 dark:text-red-300">{descriptionAiError}</p>
                                                        )}
                                                        {descriptionAiStatus && (
                                                            <p role="status" className="font-medium text-[var(--text-primary)]">{descriptionAiStatus}</p>
                                                        )}
                                                    </div>

                                                    {editForm.description.trim() && !isGeneratingDescription && (
                                                        <p className="mt-2 text-[10px] leading-4 text-[var(--text-secondary)]">
                                                            This will replace the text currently in the description box. You can still edit the AI draft before saving.
                                                        </p>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Footer */}
                        <div className="shrink-0 flex items-center justify-between gap-4 p-4 md:p-5 border-t border-[var(--border-default)]">
                            <span className="text-xs text-[var(--text-muted)] sm:hidden">
                                {totalChanges > 0 ? `${totalChanges} unsaved` : 'No changes'}
                            </span>
                            <span className="hidden sm:block text-xs text-[var(--text-muted)]">
                                {totalChanges > 0 ? 'You have unsaved changes.' : 'No changes yet.'}
                            </span>
                            <button
                                onClick={handleSave}
                                disabled={saving || totalChanges === 0}
                                className="flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-primary text-white text-sm font-black uppercase tracking-widest hover:bg-primary/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shadow-neon"
                            >
                                {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                                Save Changes
                            </button>
                        </div>
                    </>
                )}
            </div>
        </div>,
        document.body
    )
}
