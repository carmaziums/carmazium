"use client"
import { chooseWorkspace, selectedWorkspace } from "@/lib/dashboardWorkspace"
import { WorkspaceSwitcher } from "@/components/dashboard/WorkspaceSwitcher"
import { DealerServicePreferences } from "@/components/dealer/DealerServicePreferences"
import { ReplayIntroduction } from "@/components/onboarding/WebsiteIntroduction"

import * as React from "react"
import { notificationEmailsEnabled, notificationEmailPatch } from "@/lib/notificationEmailPreference"
import { FinanceProviderContact } from "@/components/finance/FinanceProviderContact"
import { FinancePreference } from "@/components/finance/FinancePreference"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import {
    AlertCircle,
    Building2,
    Car,
    CheckCircle2,
    Loader2,
    Shield,
    ShieldCheck,
    Star,
    User,
    Bell,
    CreditCard,
    LockKeyhole,
    Palette,
    Settings2,
    Landmark,
    ExternalLink,
} from "lucide-react"
import { apiClient } from "@/lib/apiClient"
import { useAuth } from "@/context/AuthContext"
import { Button } from "@/components/ui/Button"
import { ThemeToggle } from "@/components/ui/ThemeToggle"
import { ProfileImageUploader } from "@/components/profile/ProfileImageUploader"
import { ServiceBadgePill } from "@/components/profile/ServiceBadgePill"
import { KycOverlayForm } from "@/components/dashboard/KycOverlayForm"
import { DeleteAccountSection } from "@/components/dashboard/DeleteAccountSection"
import { resetPassword, startStripeConnectOnboarding, getStripeConnectStatus, updateBankDetails, type StripeConnectStatus } from "@/lib/listingApi"

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const
type SettingsSection = "personal" | "business" | "verification" | "notifications" | "payouts" | "appearance" | "security" | "reviews" | "account"
const SETTINGS_SECTIONS = new Set<SettingsSection>(["personal", "business", "verification", "notifications", "payouts", "appearance", "security", "reviews", "account"])

type ServiceBadge = { key: string; label: string; verified: boolean }
type PublicProfileSummary = {
    badges: ServiceBadge[]
    rating: { average: number; count: number }
}
type ReviewItem = {
    id: string
    rating: number
    comment: string | null
    createdAt: string
    reviewer?: { id: string; displayName: string; avatar: string | null }
    target?: { id: string; displayName: string; avatar: string | null }
}

export default function ProfilePage() {
    return <React.Suspense fallback={<div className="p-8" role="status">Loading account settings…</div>}><ProfileContent /></React.Suspense>
}

function ProfileContent() {
    const searchParams = useSearchParams()
    const { profile, refreshProfile, loading: authLoading } = useAuth()
    const router = useRouter()
    const [loading, setLoading] = React.useState(false)
    const [personalLoading, setPersonalLoading] = React.useState(false)
    const [success, setSuccess] = React.useState<string | null>(null)
    const [roleError, setRoleError] = React.useState<string | null>(null)
    const [businessLoading, setBusinessLoading] = React.useState(false)
    const [showBusinessVerification, setShowBusinessVerification] = React.useState(false)
    const [publicSummary, setPublicSummary] = React.useState<PublicProfileSummary | null>(null)
    const [receivedReviews, setReceivedReviews] = React.useState<ReviewItem[]>([])
    const [givenReviews, setGivenReviews] = React.useState<ReviewItem[]>([])
    const [activeSection, setActiveSection] = React.useState<SettingsSection>("personal")
    const [notificationsReady, setNotificationsReady] = React.useState(false)
    const [notificationEmails, setNotificationEmails] = React.useState(true)
    const [notifyOnSale, setNotifyOnSale] = React.useState(true)
    const [showPublicProfile, setShowPublicProfile] = React.useState(true)
    const [notificationSaving, setNotificationSaving] = React.useState(false)
    const [bankName, setBankName] = React.useState("")
    const [bankSortCode, setBankSortCode] = React.useState("")
    const [bankAccountNumber, setBankAccountNumber] = React.useState("")
    const [bankSaving, setBankSaving] = React.useState(false)
    const [stripeStatus, setStripeStatus] = React.useState<StripeConnectStatus | null>(null)
    // A failed check must not read as "Not connected" (same rule as the dashboard).
    const [stripeStatusFailed, setStripeStatusFailed] = React.useState(false)
    const [stripeLoading, setStripeLoading] = React.useState(false)
    // A status return never means funds were received; re-fetch provider state.
    const [oldPassword, setOldPassword] = React.useState("")
    const [newPassword, setNewPassword] = React.useState("")
    const [confirmPassword, setConfirmPassword] = React.useState("")
    const [passwordSaving, setPasswordSaving] = React.useState(false)

    React.useEffect(() => {
        const section = searchParams.get("section")
        setActiveSection(section && SETTINGS_SECTIONS.has(section as SettingsSection) ? section as SettingsSection : "personal")
    }, [searchParams])
    const selectSection = (section: SettingsSection) => {
        setActiveSection(section)
        window.history.pushState(null, "", `/profile?section=${section}`)
        window.scrollTo({ top: 0, behavior: "smooth" })
        setSuccess(null)
        setRoleError(null)
    }

    React.useEffect(() => {
        if (!profile?.id) return
        let cancelled = false
        apiClient<{ data: { preferences?: unknown; notifyOnSale?: boolean; showPublicProfile?: boolean; bankAccountName?: string; bankSortCode?: string; bankAccountNumber?: string } }>("/users/me")
            .then(({ data }) => {
                if (cancelled) return
                if (typeof data.notifyOnSale === "boolean" && typeof data.showPublicProfile === "boolean") {
                    setNotificationEmails(notificationEmailsEnabled(data.preferences))
                    setNotifyOnSale(data.notifyOnSale)
                    setShowPublicProfile(data.showPublicProfile)
                    setNotificationsReady(true)
                }
                setBankName(data.bankAccountName || "")
                setBankSortCode(data.bankSortCode || "")
                setBankAccountNumber(data.bankAccountNumber || "")
            }).catch(() => {
                if (!cancelled) setRoleError("Some account preferences could not be loaded. Existing settings will not be overwritten.")
            })
        getStripeConnectStatus()
            .then((status) => { if (!cancelled) { setStripeStatus(status); setStripeStatusFailed(false) } })
            .catch(() => { if (!cancelled) setStripeStatusFailed(true) })
        return () => { cancelled = true }
    }, [profile?.id])

    const saveNotifications = async () => {
        if (!notificationsReady) return
        setNotificationSaving(true)
        setRoleError(null)
        try {
            const { data: latest } = await apiClient<{ data: { preferences?: unknown } }>("/users/me")
            await apiClient("/users/me", { method: "PATCH", body: JSON.stringify({ notifyOnSale, showPublicProfile, preferences: notificationEmailPatch(latest.preferences, notificationEmails) }) })
            await refreshProfile()
            setSuccess("Notification and privacy preferences saved.")
        } catch (error) {
            setRoleError(error instanceof Error ? error.message : "Could not save your preferences.")
        } finally {
            setNotificationSaving(false)
        }
    }

    const saveBank = async () => {
        if (!bankName.trim() || !bankSortCode.trim() || !bankAccountNumber.trim()) {
            setRoleError("Complete all three bank details before saving."); return
        }
        const sortCode = bankSortCode.replace(/[\s-]/g, "")
        const accountNumber = bankAccountNumber.replace(/\s/g, "")
        if (!/^\d{6}$/.test(sortCode) || !/^\d{8}$/.test(accountNumber)) {
            setRoleError("Enter a 6-digit UK sort code and an 8-digit account number."); return
        }
        setBankSaving(true)
        setRoleError(null)
        setSuccess(null)
        try {
            await updateBankDetails({ bankAccountName: bankName.trim(), bankSortCode: sortCode, bankAccountNumber: accountNumber })
            setBankSortCode(sortCode)
            setBankAccountNumber(accountNumber)
            setSuccess("Bank details saved for your seller bonus. Payment is arranged after your eligible handover is approved.")
        } catch (error) {
            setRoleError(error instanceof Error ? error.message : "Could not save payout details.")
        } finally {
            setBankSaving(false)
        }
    }

    const connectStripe = async () => {
        setStripeLoading(true)
        setRoleError(null)
        try {
            const origin = window.location.origin
            const { url } = await startStripeConnectOnboarding(
                `${origin}/profile?section=payouts&stripe_connect=return`,
                `${origin}/profile?section=payouts&stripe_connect=refresh`,
            )
            window.location.assign(url)
        } catch (error) {
            setRoleError(error instanceof Error ? error.message : "Could not open secure payout onboarding.")
            setStripeLoading(false)
        }
    }

    const changePassword = async (event: React.FormEvent) => {
        event.preventDefault()
        if (!oldPassword || newPassword.length < 8 || newPassword !== confirmPassword) {
            setRoleError("Enter your current password and a matching new password of at least 8 characters."); return
        }
        setPasswordSaving(true)
        setRoleError(null)
        try {
            await resetPassword(oldPassword, newPassword)
            setOldPassword(""); setNewPassword(""); setConfirmPassword("")
            setSuccess("Password updated successfully.")
        } catch (error) {
            setRoleError(error instanceof Error ? error.message : "Could not update your password.")
        } finally {
            setPasswordSaving(false)
        }
    }

    const dealerKyc = profile?.dealerProfile?.kyc
    const isSoleTraderKyc = dealerKyc?.businessType === "SOLE_PROPRIETORSHIP"
    const businessTypeLabel = dealerKyc
        ? (isSoleTraderKyc ? "Sole Trader" : "Registered Company")
        : "Not selected"
    const verificationStatus = dealerKyc?.status || "Not submitted"

    const [personalForm, setPersonalForm] = React.useState({
        firstName: "",
        lastName: "",
        phone: "",
        location: "",
        postcode: "",
    })
    const [businessForm, setBusinessForm] = React.useState({
        companyName: "",
        registrationNumber: "",
        vatNumber: "",
        businessAddress: "",
        phone: "",
        website: "",
        description: "",
        warrantyOffered: false,
        warrantyDetails: "",
        financeOffered: false,
        financeDetails: "",
        logo: "",
        openingHours: Object.fromEntries(DAYS.map((day) => [day, ""])) as Record<string, string>,
    })

    React.useEffect(() => {
        if (!profile) return
        setPersonalForm({
            firstName: profile.firstName || "",
            lastName: profile.lastName || "",
            phone: profile.phone || "",
            location: profile.location || "",
            postcode: profile.postcode || "",
        })
        const dealer = profile.dealerProfile
        setBusinessForm({
            companyName: dealer?.companyName || "",
            registrationNumber: dealer?.registrationNumber || "",
            vatNumber:
                dealer?.vatNumber?.startsWith?.("PENDING-")
                || dealer?.vatNumber?.startsWith?.("SOLE-TRADER-NOT-VAT-")
                    ? ""
                    : dealer?.vatNumber || "",
            businessAddress: dealer?.businessAddress || "",
            phone: dealer?.phone || "",
            website: dealer?.website || "",
            description: dealer?.description || "",
            warrantyOffered: dealer?.warrantyOffered === true,
            warrantyDetails: dealer?.warrantyDetails || "",
            financeOffered: dealer?.financeOffered === true,
            financeDetails: dealer?.financeDetails || "",
            logo: dealer?.logo || "",
            openingHours: {
                ...Object.fromEntries(DAYS.map((day) => [day, ""])),
                ...(dealer?.openingHours || {}),
            },
        })
    }, [profile])

    const loadReputation = React.useCallback(async () => {
        if (!profile?.id) return
        try {
            const [summaryResponse, receivedResponse, givenResponse] = await Promise.all([
                apiClient<{ success: boolean; data: PublicProfileSummary }>(`/profiles/${profile.id}`),
                apiClient<{ success: boolean; data: { data: ReviewItem[] } }>(`/profiles/${profile.id}/reviews?limit=20`),
                apiClient<{ success: boolean; data: { data: ReviewItem[] } }>(`/profiles/me/reviews/given?limit=20`),
            ])
            setPublicSummary(summaryResponse.data)
            setReceivedReviews(receivedResponse.data.data || [])
            setGivenReviews(givenResponse.data.data || [])
        } catch (error) {
            console.warn("Could not load profile reputation", error)
        }
    }, [profile?.id])

    React.useEffect(() => {
        loadReputation()
    }, [loadReputation])

    const saveProfileImage = async (url: string) => {
        await apiClient("/users/me", { method: "PATCH", body: JSON.stringify({ profileImage: url }) })
        await refreshProfile()
    }

    const handleUpdatePersonal = async () => {
        setPersonalLoading(true)
        setSuccess(null)
        setRoleError(null)
        try {
            await apiClient("/users/me", { method: "PATCH", body: JSON.stringify(personalForm) })
            await refreshProfile()
            setSuccess("Personal profile updated successfully.")
        } catch (error) {
            setRoleError(error instanceof Error ? error.message : "Could not update your profile.")
        } finally {
            setPersonalLoading(false)
        }
    }

    const businessPayload = React.useCallback((extra?: Record<string, unknown>) => ({
        companyName: businessForm.companyName.trim(),
        ...(!isSoleTraderKyc && businessForm.registrationNumber.trim() ? { registrationNumber: businessForm.registrationNumber.trim() } : {}),
        ...(!isSoleTraderKyc && businessForm.vatNumber.trim() ? { vatNumber: businessForm.vatNumber.trim() } : {}),
        ...(businessForm.businessAddress.trim() ? { businessAddress: businessForm.businessAddress.trim() } : {}),
        ...(businessForm.phone.trim() ? { phone: businessForm.phone.trim() } : {}),
        ...(businessForm.website.trim() ? { website: businessForm.website.trim() } : {}),
        description: businessForm.description.trim(),

        openingHours: Object.fromEntries(Object.entries(businessForm.openingHours).filter(([, value]) => value.trim())),
        ...extra,
    }), [businessForm, isSoleTraderKyc])

    const handleUpdateBusiness = async () => {
        if (!businessForm.companyName.trim()) {
            setRoleError("Business / trading name is required.")
            return
        }
        setBusinessLoading(true)
        setSuccess(null)
        setRoleError(null)
        try {
            const payload = businessPayload()
            await apiClient("/users/dealer-profile", {
                method: "PATCH",
                body: JSON.stringify(payload),
            })
            // The legacy DealerProfile create branch predates openingHours and
            // does not persist that field on the first insert. If this is the
            // Partner's first business save, immediately run the same payload
            // through the update branch so the complete profile is stored.
            if (!profile?.dealerProfile) {
                await apiClient("/users/dealer-profile", {
                    method: "PATCH",
                    body: JSON.stringify(payload),
                })
            }
            setSuccess("Partner business profile updated successfully.")
            await refreshProfile()
            await loadReputation()
        } catch (error) {
            setRoleError(error instanceof Error ? error.message : "Could not update the Partner business profile.")
        } finally {
            setBusinessLoading(false)
        }
    }

    const saveBusinessLogo = async (url: string) => {
        if (!businessForm.companyName.trim()) throw new Error("Enter the business / trading name before uploading the logo.")
        await apiClient("/users/dealer-profile", {
            method: "PATCH",
            body: JSON.stringify(businessPayload({ logo: url })),
        })
        setBusinessForm((current) => ({ ...current, logo: url }))
        await refreshProfile()
        await loadReputation()
    }

    const handleRoleElevation = async (newRole: "BUYER" | "DEALER") => {
        setLoading(true)
        setSuccess(null)
        setRoleError(null)
        try {
            await apiClient("/users/elevate", { method: "POST", body: JSON.stringify({ newRole }) })
            await refreshProfile()
            if (newRole === "DEALER") {
                router.push("/dashboard/dealer")
                return
            }
            setSuccess("Your account is now set up as a Personal Account.")
        } catch (error) {
            setRoleError(error instanceof Error ? error.message : "Could not change your account type. Please try again.")
        } finally {
            setLoading(false)
        }
    }

    if (authLoading) {
        return <div className="flex items-center justify-center min-h-[60vh]"><Loader2 className="animate-spin text-primary" /></div>
    }

    if (!profile) {
        return <section className="mx-auto max-w-lg px-5 py-24 space-y-4">
            <h1 className="text-2xl font-bold">Account settings are unavailable</h1>
            <p>We could not load your account. Retry, or sign in again if your session has expired.</p>
            <div className="flex flex-wrap gap-3"><Button onClick={() => void refreshProfile()}>Retry loading account</Button><Link href="/auth/login?redirect=%2Fprofile" className="underline p-3">Sign in again</Link></div>
        </section>
    }

    if (showBusinessVerification) {
        return (
            <KycOverlayForm
                allowApprovedReverification
                onExit={async () => {
                    setShowBusinessVerification(false)
                    await refreshProfile()
                }}
            />
        )
    }

    const currentRole = profile?.role || ""
    const isPersonal = currentRole === "BUYER" || currentRole === "SELLER"
    const isPartner = currentRole === "DEALER" || currentRole === "CONTRACTOR"
    // A legacy dealerProfile record does not turn a personal account into a Partner.
    // Business settings are only available after explicitly switching account type.
    const workspace = selectedWorkspace(profile)
    const employerWorkspace = workspace.id.startsWith('dealer:') && workspace.id !== 'dealer:' + profile.dealerProfile?.id
    const canOwnDealershipProfile = isPartner && !employerWorkspace
    const accountLabel = isPersonal ? "Personal Account" : isPartner ? "Partner Account" : currentRole
    const initials = `${profile?.firstName?.[0] || ""}${profile?.lastName?.[0] || ""}` || profile?.email?.[0] || "C"
    const isSellerEligible = isPersonal || isPartner
    const sections: { key: SettingsSection; label: string; icon: React.ComponentType<{ size?: number; className?: string }> }[] = [
        { key: "personal", label: "Personal details", icon: User },
        ...(canOwnDealershipProfile ? [
            { key: "business" as const, label: "Business profile", icon: Building2 },
            { key: "verification" as const, label: "Verification", icon: ShieldCheck },
        ] : []),
        { key: "notifications", label: "Notifications & privacy", icon: Bell },
        ...(isSellerEligible ? [{ key: "payouts" as const, label: "Payouts", icon: Landmark }] : []),
        { key: "appearance", label: "Appearance", icon: Palette },
        { key: "security", label: "Security", icon: LockKeyhole },
        { key: "reviews", label: "Ratings & reviews", icon: Star },
        { key: "account", label: "Account type", icon: Settings2 },
    ]
    const currentSection = sections.some((section) => section.key === activeSection) ? activeSection : "personal"

    return (
        <div className="max-w-5xl mx-auto pt-24 pb-12 px-4">
            <Link href="/dashboard" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary mb-3">Back to dashboard</Link>
            <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
                <div><h1 className="text-3xl font-bold font-heading">Account Settings</h1><p className="mt-2 text-sm" style={{ color: "var(--text-muted)" }}>{isPartner ? 'One place for your profile, business, notifications, payouts and security.' : 'Manage your personal profile, notifications, payouts and security.'}</p></div>
                {isPartner && <Link href="/business-partner-agreement" className="text-sm font-bold text-primary underline">Business Partner Agreement</Link>}
                {profile?.id && <div className="flex flex-wrap gap-3"><ReplayIntroduction /><Link href={`/profile/${profile.id}`}><Button variant="outline">View Public Profile</Button></Link></div>}
            </div>

            <div className="glass-card p-5 sm:p-8 mb-6">
                <div className="grid gap-8 md:grid-cols-[auto_1fr] md:items-center">
                    <ProfileImageUploader
                        currentUrl={profile?.profileImage}
                        fallback={initials}
                        folder={`profiles/${profile?.id || "unknown"}`}
                        label="Profile photo"
                        onSave={saveProfileImage}
                    />
                    <div>
                        <h2 className="text-xl font-bold">{profile?.firstName} {profile?.lastName}</h2>
                        <p style={{ color: "var(--text-muted)" }}>{profile?.email}</p>
                        <div className="mt-3 flex flex-wrap gap-2">
                            <span className="inline-flex items-center gap-2 rounded-full border border-violet-400/45 bg-gradient-to-r from-violet-500/20 to-indigo-500/10 px-3 py-1.5 text-xs font-bold text-violet-700 shadow-[0_0_18px_rgba(139,92,246,0.12)] dark:text-violet-100"><Shield size={13} /> {accountLabel}</span>
                            {publicSummary?.badges.map((badge) => <ServiceBadgePill key={badge.key} badge={badge} compact />)}
                        </div>
                        <div className="mt-4 flex items-center gap-2 text-sm">
                            <Stars rating={publicSummary?.rating.average || 0} />
                            <strong>{(publicSummary?.rating.average || 0).toFixed(1)}</strong>
                            <span style={{ color: "var(--text-muted)" }}>({publicSummary?.rating.count || 0} reviews)</span>
                        </div>
                    </div>
                </div>
            </div>

            <nav aria-label="Account settings sections" className="glass-card p-3 sm:p-4 mb-7">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {sections.map(({ key, label, icon: Icon }) => (
                        <button
                            key={key}
                            type="button"
                            onClick={() => selectSection(key)}
                            aria-current={currentSection === key ? "page" : undefined}
                            className={`flex min-h-12 items-center gap-2 rounded-xl px-3 py-3 text-left text-xs sm:text-sm font-semibold transition-colors ${currentSection === key ? "bg-primary text-white" : "border border-[var(--border-default)] bg-[var(--bg-input)] hover:border-primary/50"}`}
                        >
                            <Icon size={18} className="shrink-0" />
                            <span>{label}</span>
                        </button>
                    ))}
                </div>
            </nav>
            {success && <div className="mb-6 p-4 bg-green-500/10 border border-green-500/50 rounded-xl text-green-700 dark:text-green-200 flex items-center gap-3"><CheckCircle2 size={18} /> {success}</div>}
            {roleError && <div className="mb-6 p-4 bg-red-500/10 border border-red-500/40 rounded-xl text-red-600 dark:text-red-300 flex items-start gap-3"><AlertCircle size={18} className="mt-0.5 shrink-0" /> {roleError}</div>}

            {currentSection === "personal" && <section className="mb-8">
                <h3 className="text-xl font-bold mb-6">Personal details</h3>
                <div className="glass-card p-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <Field label="First name" value={personalForm.firstName} onChange={(value) => setPersonalForm({ ...personalForm, firstName: value })} />
                        <Field label="Last name" value={personalForm.lastName} onChange={(value) => setPersonalForm({ ...personalForm, lastName: value })} />
                        <Field label="Phone" value={personalForm.phone} onChange={(value) => setPersonalForm({ ...personalForm, phone: value })} />
                        <Field label="Postcode" value={personalForm.postcode} onChange={(value) => setPersonalForm({ ...personalForm, postcode: value })} />
                        <div className="md:col-span-2"><Field label="Location / area" value={personalForm.location} onChange={(value) => setPersonalForm({ ...personalForm, location: value })} /></div>
                    </div>
                    <Button className="mt-6" onClick={handleUpdatePersonal} disabled={personalLoading}>{personalLoading && <Loader2 className="animate-spin mr-2" size={16} />}Save Personal Profile</Button>
                </div>
            </section>}

            {currentSection === "appearance" && <section className="mb-8">
                <h3 className="text-xl font-bold mb-6">Appearance</h3>
                <div className="glass-card p-6 flex items-center justify-between">
                    <div><p className="font-semibold">Theme</p><p className="text-sm" style={{ color: "var(--text-muted)" }}>Switch between light and dark mode</p></div>
                    <ThemeToggle />
                </div>
            </section>}

            {currentSection === "account" && isPartner && (
                <section className="mb-12">
                    <h3 className="text-xl font-bold mb-4 flex items-center gap-2"><Building2 className="text-primary" /> Partner Account</h3>
                    <div className="glass-card p-6 flex flex-col md:flex-row md:items-center justify-between gap-5">
                        <div><p className="font-bold">One business account, multiple services</p><p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>Manage vehicle sales, approved delivery and recovery, and inspection services under one Partner Account. Finance and warranty badges apply only to your own listings.</p></div>
                        <Link href="/dashboard/partner"><Button>Open Partner Dashboard</Button></Link>
                    </div>
                </section>
            )}

            {currentSection === "business" && canOwnDealershipProfile && (
                <section className="mb-12">
                    <h3 className="text-xl font-bold mb-6 flex items-center gap-2"><Building2 className="text-primary" /> Partner Business Profile</h3>
                    <div className="glass-card p-8 space-y-8">
                        <ProfileImageUploader
                            currentUrl={businessForm.logo || profile?.dealerProfile?.logo}
                            fallback={businessForm.companyName || "CM"}
                            folder={`partner-logos/${profile?.id || "unknown"}`}
                            label="Business / dealership logo"
                            onSave={saveBusinessLogo}
                            square
                        />
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <Field
                                label={isSoleTraderKyc ? "Trading Name *" : "Business / Trading Name *"}
                                value={businessForm.companyName}
                                onChange={(value) => setBusinessForm({ ...businessForm, companyName: value })}
                            />
                            {!isSoleTraderKyc && (
                                <>
                                    <Field label="Company Registration Number" value={businessForm.registrationNumber} onChange={(value) => setBusinessForm({ ...businessForm, registrationNumber: value })} />
                                    <Field label="VAT Number" value={businessForm.vatNumber} onChange={(value) => setBusinessForm({ ...businessForm, vatNumber: value })} />
                                </>
                            )}
                            <Field label="Phone" value={businessForm.phone} onChange={(value) => setBusinessForm({ ...businessForm, phone: value })} />
                            <Field label="Website" type="url" value={businessForm.website} onChange={(value) => setBusinessForm({ ...businessForm, website: value })} />
                            <div className="md:col-span-2"><Field label="Business Address / Service Area" value={businessForm.businessAddress} onChange={(value) => setBusinessForm({ ...businessForm, businessAddress: value })} /></div>
                            <div className="space-y-2 md:col-span-2">
                                <label htmlFor="dealership-description" className="text-sm font-bold uppercase" style={{ color: "var(--text-muted)" }}>About Your Dealership</label>
                                <p className="mb-2 text-xs text-[var(--text-secondary)]">Tell buyers what your business does and what makes it different. MaziuM can add this introduction to your vehicle descriptions. Do not include phone numbers or website links in Auction copy.</p>
                                <textarea id="dealership-description" value={businessForm.description} onChange={(event) => setBusinessForm({ ...businessForm, description: event.target.value })} rows={4} maxLength={2000} className="w-full border rounded-lg px-4 py-3 focus:border-primary focus:ring-1 focus:ring-primary outline-none resize-none" style={{ background: "var(--bg-input)", borderColor: "var(--border-default)", color: "var(--text-primary)" }} />
                            </div>
                        </div>
                        <DealerServicePreferences />
                        <FinancePreference />
                        <div>
                            <h4 className="font-bold mb-3">Opening Hours</h4>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {DAYS.map((day) => <Field key={day} label={day} placeholder="e.g. 09:00–17:30 or Closed" value={businessForm.openingHours[day] || ""} onChange={(value) => setBusinessForm({ ...businessForm, openingHours: { ...businessForm.openingHours, [day]: value } })} />)}
                            </div>
                        </div>
                        <Button onClick={handleUpdateBusiness} disabled={businessLoading}>{businessLoading && <Loader2 className="animate-spin mr-2" size={16} />}Save Business Profile</Button>
                    </div>
                </section>
            )}


            {currentSection === "verification" && canOwnDealershipProfile && (
                <section className="mb-8">
                    <h3 className="text-xl font-bold mb-5">Business verification</h3>
                    <p className="mb-5 text-sm" style={{ color: "var(--text-muted)" }}>Review your legal business type and verification status. Changing a previously approved type requires re-verification.</p>
                        <div className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-input)] p-5">
                            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex items-start gap-3">
                                    <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 border border-primary/20">
                                        <ShieldCheck size={18} className="text-primary" />
                                    </div>
                                    <div>
                                        <p className="text-xs font-bold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                                            Business Type
                                        </p>
                                        <p className="mt-1 text-lg font-black">{businessTypeLabel}</p>
                                        <p className="mt-1 text-sm" style={{ color: "var(--text-muted)" }}>
                                            Verification status: <span className="font-semibold">{verificationStatus}</span>
                                        </p>
                                    </div>
                                </div>
                                <Button
                                    type="button"
                                    variant="outline"
                                    className="gap-2 self-start sm:self-auto"
                                    onClick={() => setShowBusinessVerification(true)}
                                >
                                    <ShieldCheck size={16} />
                                    {dealerKyc?.status === "APPROVED"
                                        ? "Change Business Type / Re-verify"
                                        : dealerKyc
                                            ? "Update Business Verification"
                                            : "Choose Business Type"}
                                </Button>
                            </div>
                            <p className="mt-4 text-sm leading-relaxed" style={{ color: "var(--text-muted)" }}>
                                You can operate as a Registered Company or a Sole Trader. Changing legal type uses the same dealer account and existing verification payment; approved accounts are re-verified after the new legal type is submitted.
                            </p>
                        </div>


                </section>
            )}

            {currentSection === "notifications" && (
                <section className="mb-8">
                    <h3 className="text-xl font-bold mb-5">Notifications & privacy</h3>
                    <div className="glass-card p-5 sm:p-7 space-y-5">
                        <p className="text-sm" style={{ color: "var(--text-muted)" }}>Control the preferences currently supported by your account. Messages and essential transaction notices continue to be delivered as required.</p>
                        {!notificationsReady ? (
                            <p role="status" className="rounded-xl border border-amber-500/30 p-4 text-sm" style={{ color: "var(--text-secondary)" }}>Your saved preferences are unavailable. The app will not change them until they can be loaded. Try reloading this page.</p>
                        ) : (
                            <>
                                <label className="flex items-center justify-between gap-5 border-b border-[var(--border-default)] pb-5">
                                    <span><strong className="block">Account notification emails</strong><span className="mt-1 block text-sm" style={{ color: "var(--text-muted)" }}>Email me about account notifications, including new service jobs that match my approved services and coverage. Turning this off keeps notifications in my account. Essential transaction emails are separate.</span></span>
                                    <input type="checkbox" checked={notificationEmails} onChange={(event) => setNotificationEmails(event.target.checked)} className="h-5 w-5 shrink-0 accent-primary" />
                                </label>
                                <label className="flex items-center justify-between gap-5 border-b border-[var(--border-default)] pb-5">
                                    <span><strong className="block">Sale email notifications</strong><span className="mt-1 block text-sm" style={{ color: "var(--text-muted)" }}>Receive emails when your vehicle listings sell.</span></span>
                                    <input type="checkbox" checked={notifyOnSale} onChange={(event) => setNotifyOnSale(event.target.checked)} className="h-5 w-5 shrink-0 accent-primary" />
                                </label>
                                <label className="flex items-center justify-between gap-5">
                                    <span><strong className="block">Public profile visibility</strong><span className="mt-1 block text-sm" style={{ color: "var(--text-muted)" }}>Allow your profile to be displayed publicly. This does not bypass trading verification or listing visibility rules.</span></span>
                                    <input type="checkbox" checked={showPublicProfile} onChange={(event) => setShowPublicProfile(event.target.checked)} className="h-5 w-5 shrink-0 accent-primary" />
                                </label>
                                <Button onClick={saveNotifications} disabled={notificationSaving}>{notificationSaving && <Loader2 className="mr-2 animate-spin" size={16} />}Save preferences</Button>
                            </>
                        )}
                    </div>
                </section>
            )}

            {currentSection === "payouts" && isSellerEligible && (
                <section className="mb-8">
                    <h3 className="text-xl font-bold mb-5">Payouts & bank account</h3>
                    <div className="glass-card p-5 sm:p-7 space-y-6">
                        <p className="text-sm" style={{ color: "var(--text-muted)" }}>Vehicle buyers pay sellers directly. Add your bank details below for an eligible £100 CarMazium seller bonus after approved handover. CarMazium can use these details to arrange a bank transfer without you opening a Stripe account. Saving details does not mean a payment has been sent.</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                            <Field label="Account holder name" value={bankName} onChange={setBankName} />
                            <Field label="Sort code" value={bankSortCode} onChange={setBankSortCode} />
                            <div className="sm:col-span-2"><Field label="Account number" value={bankAccountNumber} onChange={setBankAccountNumber} /></div>
                        </div>
                        <Button onClick={saveBank} disabled={bankSaving}>{bankSaving && <Loader2 size={16} className="animate-spin mr-2" />}Save bank details</Button>
                        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--border-default)] p-4">
                            <div><strong className="block">Stripe Connect payouts</strong><p className="mt-1 text-sm" style={{ color: "var(--text-muted)" }}>For service-provider payments and seller bonuses sent through Stripe Connect. This is separate from the bank details above.</p><p className="mt-1 text-sm" style={{ color: "var(--text-muted)" }}>{stripeStatus?.payoutsEnabled ? "Payouts enabled" : stripeStatus?.connected ? "Connection needs attention or additional onboarding" : stripeStatusFailed ? "We couldn't check your payout status. Refresh the page before connecting." : "Not connected"}</p></div>
                            <Button variant="outline" onClick={connectStripe} disabled={stripeLoading || !!stripeStatus?.payoutsEnabled}>{stripeLoading ? <Loader2 size={16} className="animate-spin" /> : <ExternalLink size={16} className="mr-2" />}{stripeStatus?.payoutsEnabled ? "Payouts enabled" : stripeStatus?.connected ? "Complete onboarding" : "Connect payout account"}</Button>
                        </div>
                    </div>
                </section>
            )}

            {currentSection === "security" && (
                <section className="mb-8">
                    <h3 className="text-xl font-bold mb-5">Password & account security</h3>
                    <form onSubmit={changePassword} className="glass-card p-5 sm:p-7 space-y-5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                            <div className="sm:col-span-2"><label htmlFor="current-password" className="text-sm font-semibold block mb-2">Current password</label><input id="current-password" type="password" autoComplete="current-password" value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-3" /></div>
                            <div><label htmlFor="new-password" className="text-sm font-semibold block mb-2">New password</label><input id="new-password" type="password" autoComplete="new-password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-3" /></div>
                            <div><label htmlFor="confirm-password" className="text-sm font-semibold block mb-2">Confirm password</label><input id="confirm-password" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-3" /></div>
                        </div>
                        <Button type="submit" disabled={passwordSaving}>{passwordSaving && <Loader2 size={16} className="animate-spin mr-2" />}Change password</Button>
                    </form>
                    <div className="mt-6"><DeleteAccountSection /></div>
                </section>
            )}

            {currentSection === "reviews" && <section className="mb-8">
                <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
                    <div><h3 className="text-xl font-bold">Ratings & Reviews</h3><p className="text-sm mt-1" style={{ color: "var(--text-muted)" }}>See what others have written about you and the reviews you have given.</p></div>
                    {profile?.id && <Link href={`/profile/${profile.id}`}><Button size="sm">Open public reviews</Button></Link>}
                </div>
                <div className="grid gap-6 lg:grid-cols-2">
                    <ReviewPanel title="Reviews received" items={receivedReviews} mode="received" />
                    <ReviewPanel title="Reviews given" items={givenReviews} mode="given" />
                </div>
            </section>}

            {currentSection === "account" && <section id="upgrade-role" className="scroll-mt-28">
                <h3 className="text-xl font-bold mb-3 flex items-center gap-2"><Car className="text-primary" /> Account Type</h3>
                <p className="mb-7" style={{ color: "var(--text-muted)" }}>Personal accounts are for individual buyers and sellers. Businesses use one Partner Account and add the services they need from the Partner Dashboard.</p>
                {(currentRole.includes("INSURANCE") || currentRole === "CONTRACTOR") && (
                    <div className="glass-card p-5 mb-6">
                        <p className="font-bold mb-2">Partner integration and service configuration</p>
                        <p className="text-sm mb-4" style={{ color: "var(--text-muted)" }}>Your partner-specific integrations retain their existing verification and access checks. Open your service workspace to manage them.</p>
                        <Link href={currentRole.includes("FINANCE") ? "/dashboard/finance/settings" : currentRole.includes("INSURANCE") ? "/dashboard/insurance/settings" : "/dashboard/partner#provider-business"}><Button variant="outline">Manage partner integration <ExternalLink size={15} className="ml-2" /></Button></Link>
                    </div>
                )}
                <WorkspaceSwitcher />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {!isPersonal && <AccountCard icon={User} label="Personal Account" sub="Buy and sell vehicles as an individual" button="Open Personal" loading={loading} onClick={() => chooseWorkspace(profile, "personal")} />}
                    {!isPartner && <FinancePreference />}
                    <FinanceProviderContact />
                    {(currentRole === "CONTRACTOR" || !isPartner) && <AccountCard icon={Building2} label="Dealer access" sub="Activate dealer tools on this account. Existing business details and service records stay linked; dealer verification is still required before bidding." button="Activate Dealer Access" loading={loading} onClick={() => handleRoleElevation("DEALER")} />}
                </div>
            </section>}
        </div>
    )
}

function Stars({ rating }: { rating: number }) {
    return <span className="inline-flex gap-0.5">{[1, 2, 3, 4, 5].map((star) => <Star key={star} size={14} className={star <= Math.round(rating) ? "fill-yellow-400 text-yellow-400" : "text-[var(--text-muted)]"} />)}</span>
}

function ReviewPanel({ title, items, mode }: { title: string; items: ReviewItem[]; mode: "received" | "given" }) {
    return (
        <div className="glass-card p-6">
            <h4 className="font-bold mb-4">{title}</h4>
            {items.length === 0 ? <p className="text-sm" style={{ color: "var(--text-muted)" }}>No reviews yet.</p> : (
                <div className="space-y-4">
                    {items.slice(0, 5).map((review) => {
                        const person = mode === "received" ? review.reviewer : review.target
                        return <div key={review.id} className="border-b border-[var(--border-default)] pb-4 last:border-0 last:pb-0">
                            <div className="flex items-center justify-between gap-3"><Link href={person ? `/profile/${person.id}` : "#"} className="font-semibold hover:text-primary">{person?.displayName || "CarMazium Member"}</Link><Stars rating={review.rating} /></div>
                            {review.comment && <p className="mt-2 text-sm" style={{ color: "var(--text-muted)" }}>{review.comment}</p>}
                        </div>
                    })}
                </div>
            )}
        </div>
    )
}

function Field({ label, value, onChange, type = "text", placeholder }: { label: string; value: string; onChange: (value: string) => void; type?: string; placeholder?: string }) {
    const id = React.useId()
    return <div className="space-y-2"><label htmlFor={id} className="text-sm font-bold uppercase" style={{ color: "var(--text-muted)" }}>{label}</label><input id={id} type={type} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} className="w-full border rounded-lg px-4 py-3 focus:border-primary focus:ring-1 focus:ring-primary outline-none" style={{ background: "var(--bg-input)", borderColor: "var(--border-default)", color: "var(--text-primary)" }} /></div>
}

function AccountCard({ icon: Icon, label, sub, button, loading, onClick }: { icon: React.ComponentType<{ size?: number; className?: string }>; label: string; sub: string; button: string; loading: boolean; onClick: () => void }) {
    return <div className="glass-card p-6 hover:bg-primary/5 transition-colors flex flex-col items-center text-center"><div className="w-12 h-12 rounded-full flex items-center justify-center text-primary mb-4" style={{ background: "var(--bg-input)" }}><Icon size={24} /></div><h4 className="font-bold mb-2">{label}</h4><p className="text-xs mb-6" style={{ color: "var(--text-faint)" }}>{sub}</p><Button variant="outline" size="sm" className="mt-auto w-full" disabled={loading} onClick={onClick}>{loading ? <Loader2 className="animate-spin" size={16} /> : button}</Button></div>
}
