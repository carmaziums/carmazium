"use client"

import { AccessibleModal } from "@/components/ui/AccessibleModal"
import React, { useState } from "react"
import { X, Link2, Loader2, CheckCircle, AlertTriangle, ExternalLink, Image as ImageIcon, Zap, Shield, Star } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Input } from "@/components/ui/Input"
import { previewImport, importFromUrl, createListingCheckout, type ScrapedListingPreview, type BodyTypeValue } from "@/lib/listingApi"
import { useAuth } from "@/context/AuthContext"
import { getSellerDraftWorkspace } from "@/lib/sellerDraftWorkspace"
import { getDamageCapabilities } from "@/lib/damageApi"
import type { DamageCapabilities } from "@/lib/damageModelContract"
import { retainImportDamageOrigin, importDamageCreateFields, importBodyOptions, importBodyLabel, normalizeImportBodySuggestion, CARAVAN_IMPORT_GUIDANCE } from "@/lib/importDamageDraft"

// ─── Plan definitions ────────────────────────────────────────────────────────

const PLANS = [
    {
        tier: 'BASIC' as const,
        label: 'Basic',
        price: 1,
        icon: Zap,
        colour: 'blue',
        features: ['Listed on CarMazium', 'Buyer enquiries', 'Standard visibility'],
    },
    {
        tier: 'STANDARD' as const,
        label: 'Standard',
        price: 10,
        icon: Shield,
        colour: 'violet',
        features: ['Everything in Basic', 'Verified badge', 'Priority in search results', 'VIN report included'],
        popular: true,
    },
    {
        tier: 'PREMIUM' as const,
        label: 'Premium',
        price: 25,
        icon: Star,
        colour: 'amber',
        features: ['Everything in Standard, including a vehicle history report', 'Premium listing badge and presentation', 'Featured Boost included for 28 days'],
    },
]

const PLAN_RING: Record<string, string> = {
    BASIC: 'border-blue-500 bg-blue-500/10',
    STANDARD: 'border-violet-500 bg-violet-500/10',
    PREMIUM: 'border-amber-500 bg-amber-500/10',
}

const PLAN_ICON_COLOUR: Record<string, string> = {
    BASIC: 'text-blue-400',
    STANDARD: 'text-violet-400',
    PREMIUM: 'text-amber-400',
}

const PLATFORM_LABELS: Record<string, string> = {
    CARGURUS: 'CarGurus',
    AUTOTRADER: 'AutoTrader',
    CARWOW: 'CarWow',
}

const PLATFORM_BADGE: Record<string, string> = {
    CARGURUS: 'text-blue-400 bg-blue-500/10 border-blue-500/30',
    AUTOTRADER: 'text-orange-400 bg-orange-500/10 border-orange-500/30',
    CARWOW: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
}

// ─── Component ───────────────────────────────────────────────────────────────

interface Props {
    onClose: () => void
    onImported?: (listingId: string) => void
}

type Step = 'url' | 'preview' | 'done'

export function ImportListingModal(props: Props) {
    const { user, loading } = useAuth()
    const workspace = getSellerDraftWorkspace(user?.id ?? '')
    if (loading || !user?.id) return null
    return <ImportListingModalContent key={JSON.stringify([user.id, workspace])} {...props} />
}

function ImportListingModalContent({ onClose, onImported }: Props) {
    const { user, loading: authLoading } = useAuth()
    const [session] = useState(() => ({ ownerId: user?.id ?? '', workspace: getSellerDraftWorkspace(user?.id ?? '') }))
    const currentOwnerRef = React.useRef<string | null>(null)
    React.useLayoutEffect(() => {
        currentOwnerRef.current = authLoading ? null : user?.id ?? null
        return () => { currentOwnerRef.current = null }
    }, [user?.id, authLoading])
    const isCurrent = React.useCallback(() => !!session.ownerId && currentOwnerRef.current === session.ownerId
        && getSellerDraftWorkspace(session.ownerId) === session.workspace, [session])
    const [damageOrigin, setDamageOrigin] = useState<DamageCapabilities | null>(null)
    const [capabilityError, setCapabilityError] = useState<string | null>(null)
    const [capabilityRetry, setCapabilityRetry] = useState(0)
    React.useEffect(() => {
        if (damageOrigin || !isCurrent()) return
        let active = true
        setCapabilityError(null)
        void getDamageCapabilities().then(value => {
            const accepted = retainImportDamageOrigin(null, value)
            if (active && isCurrent()) setDamageOrigin(previous => previous ?? accepted)
        }).catch(() => {
            if (active && isCurrent()) setCapabilityError('Vehicle shapes could not be checked. Retry before importing.')
        })
        return () => { active = false }
    }, [capabilityRetry, damageOrigin, isCurrent])
    // Step state
    const [step, setStep] = useState<Step>('url')

    // URL step
    const [url, setUrl] = useState("")

    // Preview step
    const [preview, setPreview] = useState<ScrapedListingPreview | null>(null)
    const [title, setTitle] = useState("")
    const [price, setPrice] = useState("")
    const [vrm, setVrm] = useState("")
    const [vehicleType, setVehicleType] = useState('')
    const [bodyType, setBodyType] = useState('')

    // Done step
    const [importedListingId, setImportedListingId] = useState<string | null>(null)
    const [selectedTier, setSelectedTier] = useState<'BASIC' | 'STANDARD' | 'PREMIUM'>('BASIC')
    const [reusedDraft, setReusedDraft] = useState(false)

    // Shared
    const [loading, setLoading] = useState(false)
    const [checkoutLoading, setCheckoutLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)

    // ── Handlers ─────────────────────────────────────────────────────────────

    const handleFetchPreview = async () => {
        if (!url.trim() || !isCurrent()) return
        setLoading(true)
        setError(null)
        try {
            const data = await previewImport(url.trim(), { ...session, isCurrent })
            if (!isCurrent()) return
            setPreview(data)
            setTitle(data.title ?? "")
            setPrice(data.price ? String(Math.round(data.price)) : "")
            setVrm(data.vrm ?? "")
            setVehicleType('')
            setBodyType(normalizeImportBodySuggestion(data.bodyType))
            setStep('preview')
        } catch (e: any) {
            if (!isCurrent()) return
            setError(e.message ?? "Failed to fetch listing. Check the URL and try again.")
        } finally {
            if (isCurrent()) setLoading(false)
        }
    }

    const handleImport = async () => {
        if (!preview || !price || !vrm || !title || !isCurrent()) return
        setLoading(true)
        setError(null)
        try {
            const classification = importDamageCreateFields(damageOrigin, vehicleType, bodyType)
            // Import as DRAFT — no plan yet, user picks it on the next screen
            const listing = await importFromUrl({
                url: url.trim(),
                price: Number(price),
                vrm: vrm.trim().toUpperCase(),
                title: title.trim(),
                ...classification,
                bodyType: classification.bodyType as BodyTypeValue | undefined,
            }, { ...session, isCurrent })
            if (!isCurrent()) return
            setImportedListingId(listing.id)
            setReusedDraft(listing.reusedExistingDraft === true)
            setStep('done')
            onImported?.(listing.id)
        } catch (e: any) {
            if (!isCurrent()) return
            setError(e.message ?? "Failed to import listing. Please try again.")
        } finally {
            if (isCurrent()) setLoading(false)
        }
    }

    // Package selection is applied only by the authorised checkout flow.
    const handleSelectTier = (tier: 'BASIC' | 'STANDARD' | 'PREMIUM') => setSelectedTier(tier)

    const handleActivate = async () => {
        if (!importedListingId || !isCurrent()) return
        setCheckoutLoading(true)
        setError(null)
        try {
            const { url: checkoutUrl } = await createListingCheckout(importedListingId, selectedTier, { ...session, isCurrent })
            if (!isCurrent()) return
            window.location.href = checkoutUrl
        } catch (e: any) {
            if (!isCurrent()) return
            setError(e.message ?? "Failed to start checkout.")
            setCheckoutLoading(false)
        }
    }

    const stepLabels: Record<Step, string> = {
        url: 'Paste a link from AutoTrader, CarGurus, or CarWow',
        preview: 'Review extracted data',
        done: 'Choose your listing plan',
    }

    // ── Render ────────────────────────────────────────────────────────────────

    return (
        <AccessibleModal label="Import Listing" onClose={onClose} canClose={!loading && !checkoutLoading}>
            <div
                className="relative bg-[var(--bg-dropdown)] border border-[var(--border-default)] rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl"
                onClick={e => e.stopPropagation()}
            >
                {/* Header */}
                <div className="sticky top-0 bg-[var(--bg-dropdown)] z-10 flex items-center justify-between px-6 py-4 border-b border-[var(--border-default)]">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-primary/20 flex items-center justify-center">
                            <Link2 size={18} className="text-primary" />
                        </div>
                        <div>
                            <h2 className="text-lg font-bold text-[var(--text-primary)] font-heading">Import Listing</h2>
                            <p className="text-xs text-[var(--text-muted)]">{stepLabels[step]}</p>
                        </div>
                    </div>
                    <button type="button" aria-label="Close import listing" disabled={loading || checkoutLoading} onClick={onClose} className="min-h-11 min-w-11 text-[var(--text-muted)] hover:text-primary dark:hover:text-white transition-colors">
                        <X size={20} />
                    </button>
                </div>

                {/* Step indicator */}
                <div className="flex gap-1.5 px-6 pt-4">
                    {(['url', 'preview', 'done'] as Step[]).map((s, i) => (
                        <div
                            key={s}
                            className={`h-1 flex-1 rounded-full transition-all ${
                                s === step ? 'bg-primary' :
                                (['url', 'preview', 'done'] as Step[]).indexOf(s) < (['url', 'preview', 'done'] as Step[]).indexOf(step)
                                    ? 'bg-primary/40' : 'bg-white/10'
                            }`}
                        />
                    ))}
                </div>

                <div className="p-6 space-y-5">

                    {/* ── Step 1: URL ── */}
                    {step === 'url' && (
                        <>
                            <div className="space-y-3">
                                <label className="text-sm font-semibold text-[var(--text-secondary)] block">Listing URL</label>
                                <Input
                                    value={url}
                                    onChange={e => setUrl(e.target.value)}
                                    onKeyDown={e => e.key === 'Enter' && handleFetchPreview()}
                                    placeholder="https://www.cargurus.co.uk/details/157301480"
                                    className="bg-[var(--bg-input)] border-[var(--border-default)] font-mono text-sm"
                                    autoFocus
                                />
                                <div className="flex flex-wrap gap-2">
                                    {[
                                        { label: 'cargurus.co.uk', cls: 'text-blue-400 bg-blue-500/10 border-blue-500/20' },
                                        { label: 'autotrader.co.uk', cls: 'text-orange-400 bg-orange-500/10 border-orange-500/20' },
                                        { label: 'carwow.co.uk', cls: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20' },
                                    ].map(({ label, cls }) => (
                                        <span key={label} className={`px-2 py-1 rounded text-xs border ${cls}`}>{label}</span>
                                    ))}
                                </div>
                                <p className="text-xs text-[var(--text-muted)]">
                                    We&apos;ll extract vehicle details automatically. You can review and edit everything before choosing a plan.
                                </p>
                            </div>

                            {error && <ErrorBox message={error} />}

                            <Button onClick={handleFetchPreview} disabled={loading || !url.trim()} className="w-full shadow-neon">
                                {loading
                                    ? <><Loader2 size={16} className="animate-spin mr-2" /> Fetching listing…</>
                                    : 'Extract Listing Data'}
                            </Button>
                        </>
                    )}

                    {/* ── Step 2: Preview + editable fields ── */}
                    {step === 'preview' && preview && (
                        <>
                            <div className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold border ${PLATFORM_BADGE[preview.platform] ?? 'text-[var(--text-muted)] border-gray-600'}`}>
                                <ExternalLink size={12} />
                                Imported from {PLATFORM_LABELS[preview.platform] ?? preview.platform}
                            </div>

                            {/* Image strip */}
                            {preview.images.length > 0 ? (
                                <div className="flex gap-2 overflow-x-auto pb-1">
                                    {preview.images.slice(0, 6).map((src, i) => (
                                        <img
                                            key={i}
                                            src={src}
                                            alt=""
                                            className="h-20 w-28 object-cover rounded-lg flex-shrink-0 border border-[var(--border-default)]"
                                            onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                                        />
                                    ))}
                                    {preview.images.length > 6 && (
                                        <div className="h-20 w-28 flex-shrink-0 rounded-lg bg-[var(--bg-input)] border border-[var(--border-default)] flex items-center justify-center">
                                            <span className="text-xs text-[var(--text-muted)]">+{preview.images.length - 6}</span>
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <div className="flex items-center gap-2 p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-400 text-xs">
                                    <ImageIcon size={14} /> No images extracted — you can add photos after importing.
                                </div>
                            )}

                            {/* Read-only scraped spec chips */}
                            <div className="grid grid-cols-2 gap-2">
                                {[
                                    { label: 'Make', value: preview.make },
                                    { label: 'Model', value: preview.model },
                                    { label: 'Year', value: preview.year },
                                    { label: 'Mileage', value: preview.mileage ? `${preview.mileage.toLocaleString()} miles` : undefined },
                                    { label: 'Fuel', value: preview.fuelType },
                                    { label: 'Gearbox', value: preview.transmission },
                                    { label: 'Colour', value: preview.color },
                                    { label: 'Body', value: preview.bodyType },
                                    { label: 'Engine', value: preview.engineSize ? `${(preview.engineSize / 1000).toFixed(1)}L` : undefined },
                                    { label: 'BHP', value: preview.bhp },
                                ].filter(f => f.value).map(({ label, value }) => (
                                    <div key={label} className="bg-[var(--bg-input)] rounded-lg px-3 py-2">
                                        <p className="text-[10px] text-[var(--text-muted)] uppercase tracking-wider">{label}</p>
                                        <p className="text-sm text-[var(--text-primary)] font-medium">{String(value)}</p>
                                    </div>
                                ))}
                            </div>

                            <hr className="border-[var(--border-default)]" />

                            <p className="text-xs text-[var(--text-muted)]">Confirm or correct the key details below before saving.</p>

                            {!damageOrigin && <div role="status" className="text-sm text-[var(--text-muted)]">
                                {capabilityError ?? 'Checking available vehicle shapes…'}
                                {capabilityError && <Button variant="outline" onClick={() => setCapabilityRetry(value => value + 1)}>Retry shape check</Button>}
                            </div>}
                            <div className="grid grid-cols-2 gap-4">
                                <label className="text-sm">Vehicle type
                                    <select aria-label="Vehicle type" value={vehicleType} disabled={loading} onChange={event => {
                                        const next = event.target.value
                                        setVehicleType(next)
                                        if (next === 'MOTORCYCLE' || !importBodyOptions(damageOrigin, next).includes(bodyType)) setBodyType('')
                                    }} className="mt-1 min-h-11 w-full rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-3">
                                        <option value="">Choose vehicle type</option>
                                        <option value="CAR">Car / light commercial</option><option value="MOTORCYCLE">Motorcycle</option><option value="HGV">HGV</option>
                                    </select>
                                </label>
                                {vehicleType !== 'MOTORCYCLE' && <label className="text-sm">Body shape
                                    <select aria-label="Body shape" value={bodyType} disabled={loading || !vehicleType || !damageOrigin} onChange={event => setBodyType(event.target.value)} className="mt-1 min-h-11 w-full rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-3">
                                        <option value="">Choose body shape</option>
                                        {importBodyOptions(damageOrigin, vehicleType).map(body => <option key={body} value={body}>{importBodyLabel(body)}</option>)}
                                    </select>
                                </label>}
                            </div>
                            <p className="text-xs text-[var(--text-muted)]">Check the shape yourself; the source advert’s description is only a suggestion.</p>
                            {bodyType === 'CARAVAN' && <div role="status" className="text-sm">
                                <p>{CARAVAN_IMPORT_GUIDANCE}</p><a href="/sell" onClick={onClose} className="inline-flex min-h-11 items-center underline">Open single vehicle listing form</a>
                            </div>}

                            <div className="space-y-4">
                                <div>
                                    <label className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-1.5 block">Title *</label>
                                    <Input value={title} onChange={e => setTitle(e.target.value)} className="bg-[var(--bg-input)] border-[var(--border-default)] text-sm" />
                                </div>

                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <label className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-1.5 block">Asking Price *</label>
                                        <div className="relative">
                                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] text-sm">£</span>
                                            <Input
                                                type="number"
                                                value={price}
                                                onChange={e => setPrice(e.target.value)}
                                                className="bg-[var(--bg-input)] border-[var(--border-default)] text-sm pl-7"
                                                placeholder="0"
                                            />
                                        </div>
                                    </div>
                                    <div>
                                        <label className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-1.5 block">Registration (VRM) *</label>
                                        <Input
                                            value={vrm}
                                            onChange={e => setVrm(e.target.value.toUpperCase())}
                                            className="bg-[var(--bg-input)] border-[var(--border-default)] text-sm font-mono tracking-widest"
                                            placeholder="AB12 CDE"
                                        />
                                    </div>
                                </div>
                            </div>

                            {error && <ErrorBox message={error} />}

                            <div className="flex gap-3 pt-2">
                                <Button variant="outline" disabled={loading} onClick={() => { setStep('url'); setError(null) }} className="border-[var(--border-default)] text-[var(--text-muted)]">
                                    ← Back
                                </Button>
                                <Button onClick={handleImport} disabled={loading || !damageOrigin || bodyType === 'CARAVAN' || !price || !vrm || !title} className="flex-1 shadow-neon">
                                    {loading
                                        ? <><Loader2 size={16} className="animate-spin mr-2" />Saving…</>
                                        : 'Save & Choose Plan →'}
                                </Button>
                            </div>
                        </>
                    )}

                    {/* ── Step 3: Plan selection ── */}
                    {step === 'done' && (
                        <div className="space-y-5">
                            <div className="flex items-center gap-3">
                                <div className="w-9 h-9 rounded-full bg-emerald-500/20 flex items-center justify-center flex-shrink-0">
                                    <CheckCircle size={18} className="text-emerald-400" />
                                </div>
                                <div>
                                    <p className="text-sm font-semibold">{reusedDraft ? 'Existing draft resumed' : 'Listing saved as draft'}</p>
                                    {reusedDraft && <p className="text-xs text-[var(--text-muted)]">Its saved vehicle shape and condition report are unchanged. Review the draft before submitting it.</p>}
                                    <p className="text-xs text-[var(--text-muted)]">Choose a plan at checkout. If you defer payment, the listing remains a draft and you can select a plan later.</p>
                                </div>
                            </div>

                            {/* Plan cards */}
                            <div className="grid grid-cols-1 gap-3">
                                {PLANS.map(plan => {
                                    const Icon = plan.icon
                                    const isSelected = selectedTier === plan.tier
                                    return (
                                        <button
                                            key={plan.tier}
                                            onClick={() => handleSelectTier(plan.tier)}
                                            className={`relative w-full text-left rounded-xl border p-4 transition-all ${
                                                isSelected
                                                    ? `${PLAN_RING[plan.tier]} ring-1 ring-inset ring-white/5`
                                                    : 'border-[var(--border-default)] bg-[var(--bg-input)] hover:border-primary/30'
                                            }`}
                                        >
                                            {plan.popular && (
                                                <span className="absolute -top-2.5 right-4 text-[10px] font-black uppercase tracking-widest bg-violet-600 text-white px-2.5 py-0.5 rounded-full">
                                                    Most Popular
                                                </span>
                                            )}
                                            <div className="flex items-center justify-between mb-2">
                                                <div className="flex items-center gap-2">
                                                    <Icon size={16} className={PLAN_ICON_COLOUR[plan.tier]} />
                                                    <span className="font-bold text-[var(--text-primary)] text-sm">{plan.label}</span>
                                                </div>
                                                <div className="flex items-baseline gap-0.5">
                                                    <span className="text-xl font-black">£{plan.price}</span>
                                                    <span className="text-xs text-[var(--text-muted)]">one-time</span>
                                                </div>
                                            </div>
                                            <ul className="space-y-1">
                                                {plan.features.map(f => (
                                                    <li key={f} className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                                                        <CheckCircle size={11} className={PLAN_ICON_COLOUR[plan.tier]} />
                                                        {f}
                                                    </li>
                                                ))}
                                            </ul>
                                        </button>
                                    )
                                })}
                            </div>

                            {error && <ErrorBox message={error} />}

                            <div className="flex flex-col gap-3 pt-1">
                                <Button onClick={handleActivate} disabled={checkoutLoading} className="w-full shadow-neon">
                                    {checkoutLoading
                                        ? <><Loader2 size={16} className="animate-spin mr-2" />Redirecting to payment…</>
                                        : <>Activate for £{PLANS.find(p => p.tier === selectedTier)?.price} <ExternalLink size={14} className="ml-2" /></>}
                                </Button>
                                <Button variant="outline" onClick={onClose} className="border-[var(--border-default)] text-[var(--text-muted)] text-sm">
                                    Do it later — listing saved in My Inventory
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </AccessibleModal>
    )
}

function ErrorBox({ message }: { message: string }) {
    return (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-sm">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            <span>{message}</span>
        </div>
    )
}
