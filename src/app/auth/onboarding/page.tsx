"use client"

import {type AccountTermsStatus,needsAccountNotice,accountNoticePayload} from '@/lib/accountPartnerNotice'
import Link from "next/link"
import { apiClient } from "@/lib/apiClient"
import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { CheckCircle2, Loader2, Mail, MapPin, Phone, RefreshCw, ShieldCheck, User as UserIcon } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Input } from "@/components/ui/Input"
import { useAuth } from "@/context/AuthContext"
import { updateProfile } from "@/lib/listingApi"
import { supabase } from "@/lib/supabase"
import { friendlyAuthError } from "@/lib/authErrors"
import { safeSellReturnPath } from "@/lib/sellPricingIntent"

const ONBOARDING_DRAFT_KEY = "carmazium_onboarding_draft"

export default function OnboardingPage() {
    const { user, profile, loading, refreshProfile } = useAuth()
    const router = useRouter()

    const [firstName, setFirstName] = useState("")
    const [lastName, setLastName] = useState("")
    const [phone, setPhone] = useState("")
    const [location, setLocation] = useState("")
    const [postcode, setPostcode] = useState("")
    const [initialized, setInitialized] = useState(false)
    const [pendingEmail, setPendingEmail] = useState<string | null>(null)
    const [pendingLoaded, setPendingLoaded] = useState(false)
    const [termsAccepted, setTermsAccepted] = useState(false)
    const [terms, setTerms] = useState<AccountTermsStatus|null>(null)
    useEffect(()=>{let active=true;setTerms(null);setTermsAccepted(false);if(user) apiClient<{data:AccountTermsStatus}>("/legal/terms/status").then(r=>{if(active)setTerms(r.data)}).catch(()=>{});return()=>{active=false}},[user?.id])
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState("")

    const [checkingVerification, setCheckingVerification] = useState(false)
    const [resending, setResending] = useState(false)
    const [resendSuccess, setResendSuccess] = useState(false)
    const [resendCooldown, setResendCooldown] = useState(0)
    const cooldownRef = useRef<ReturnType<typeof setInterval> | null>(null)

    const isVerified = Boolean(user?.email_confirmed_at)
    const accountEmail = user?.email || pendingEmail || ""

    // ADMIN is a server-assigned role. Verified administrators never
    // complete the buyer/seller/dealer customer profile form.
    const isVerifiedAdmin = !loading && profile?.role === "ADMIN"
    useEffect(() => {
        if (isVerifiedAdmin) router.replace("/dashboard/admin")
    }, [isVerifiedAdmin, router])

    useEffect(() => {
        if (typeof window === "undefined") return

        setPendingEmail(sessionStorage.getItem("pending_verification_email"))

        try {
            const draft = JSON.parse(sessionStorage.getItem(ONBOARDING_DRAFT_KEY) || "{}")
            setFirstName(typeof draft.firstName === "string" ? draft.firstName : "")
            setLastName(typeof draft.lastName === "string" ? draft.lastName : "")
            setPhone(typeof draft.phone === "string" ? draft.phone : "")
            setLocation(typeof draft.location === "string" ? draft.location : "")
            setPostcode(typeof draft.postcode === "string" ? draft.postcode : "")
        } catch {
            sessionStorage.removeItem(ONBOARDING_DRAFT_KEY)
        }

        setPendingLoaded(true)
    }, [])

    useEffect(() => {
        if (!pendingLoaded || loading || initialized || !user) return

        setFirstName(current => current || profile?.firstName || user.user_metadata?.first_name || user.user_metadata?.firstName || "")
        setLastName(current => current || profile?.lastName || user.user_metadata?.last_name || user.user_metadata?.lastName || "")
        setPhone(current => current || profile?.phone || "")
        setLocation(current => current || profile?.location || "")
        setPostcode(current => current || profile?.postcode || "")
        setInitialized(true)
    }, [pendingLoaded, loading, initialized, user, profile])

    useEffect(() => {
        if (!pendingLoaded || typeof window === "undefined") return
        sessionStorage.setItem(ONBOARDING_DRAFT_KEY, JSON.stringify({
            firstName,
            lastName,
            phone,
            location,
            postcode,
        }))
    }, [pendingLoaded, firstName, lastName, phone, location, postcode])

    useEffect(() => {
        if (!pendingLoaded || loading) return
        if (!user && !pendingEmail) {
            router.replace("/auth/login")
        }
    }, [pendingLoaded, loading, user, pendingEmail, router])

    useEffect(() => () => {
        if (cooldownRef.current) clearInterval(cooldownRef.current)
    }, [])

    // Only a validated internal seller route can follow a first-time profile setup.
    // Read the URL at the action point, so email verification and resends keep it.
    const sellReturn = () => typeof window === "undefined" ? null
        : safeSellReturnPath(new URLSearchParams(window.location.search).get("sellReturn"))
    const onboardingDestination = () => {
        const target = sellReturn()
        return target ? `/auth/onboarding?sellReturn=${encodeURIComponent(target)}` : "/auth/onboarding"
    }

    const getBaseUrl = () => {
        if (typeof window !== "undefined") return window.location.origin
        return process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"
    }

    const startCooldown = (seconds = 600) => {
        setResendCooldown(seconds)
        if (cooldownRef.current) clearInterval(cooldownRef.current)
        cooldownRef.current = setInterval(() => {
            setResendCooldown(previous => {
                if (previous <= 1) {
                    if (cooldownRef.current) clearInterval(cooldownRef.current)
                    return 0
                }
                return previous - 1
            })
        }, 1000)
    }

    const handleCheckVerification = async () => {
        if (!user) {
            router.push("/auth/login")
            return
        }
        setCheckingVerification(true)
        setError("")
        try {
            const { data, error: checkError } = await supabase.auth.getUser()
            if (checkError) throw checkError
            if (!data.user?.email_confirmed_at) {
                setError("Your email is not verified yet. Use the newest email link, or resend it below.")
                return
            }
            // Refresh the auth context through the SDK's TOKEN_REFRESHED event.
            const { error: refreshError } = await supabase.auth.refreshSession()
            if (refreshError) throw refreshError
            await refreshProfile()
        } catch (err) {
            setError(friendlyAuthError(err, "We couldn't check your verification. Please sign in again."))
        } finally {
            setCheckingVerification(false)
        }
    }

    const handleResendEmail = async () => {
        const emailToUse = user?.email || pendingEmail
        if (!emailToUse || resendCooldown > 0) return

        setResending(true)
        setResendSuccess(false)
        setError("")

        try {
            const apiBase = (process.env.NEXT_PUBLIC_API_URL || "https://carmazium-hjoh9w.fly.dev").replace(/\/$/, "")
            const response = await fetch(`${apiBase}/auth/send-verification`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    email: emailToUse,
                    redirectTo: `${getBaseUrl()}/auth/callback?redirect_to=${encodeURIComponent(onboardingDestination())}`,
                }),
            })

            if (!response.ok) {
                const data = await response.json().catch(() => ({}))
                throw new Error(data?.message || response.statusText || "Failed to resend verification email.")
            }

            setResendSuccess(true)
            startCooldown(600)
            setTimeout(() => setResendSuccess(false), 6000)
        } catch (err: any) {
            setError(err?.message || "Failed to resend verification email. Please try again.")
        } finally {
            setResending(false)
        }
    }

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault()
        setError("")

        if (!user || !isVerified) {
            setError("Please verify your email before completing your account.")
            return
        }

        const trimmedFirstName = firstName.trim()
        const trimmedLastName = lastName.trim()
        const trimmedPhone = phone.trim()
        const trimmedLocation = location.trim()
        const trimmedPostcode = postcode.trim()

        if (!trimmedFirstName || !trimmedLastName || !trimmedPhone || !trimmedLocation || !trimmedPostcode) {
            setError("Please complete every required field before continuing.")
            return
        }

        if (!terms || ((!terms.accepted || needsAccountNotice(terms)) && !termsAccepted)) {setError("Please review and accept the Terms before completing your account."); return}
        setSaving(true)
        try {
            if (!terms.accepted || needsAccountNotice(terms)) {const response=await apiClient<{data:{accountNoticeAccepted?:boolean}}>("/legal/terms/accept", {method:"POST",body:JSON.stringify({version:terms.version,sha256:terms.sha256,explicitAcceptance:true,channel:"WEB",accountNotice:accountNoticePayload(terms)})});if(needsAccountNotice(terms)&&response.data?.accountNoticeAccepted!==true)throw new Error("The account notice acknowledgement was not saved.")}
            await updateProfile({
                firstName: trimmedFirstName,
                lastName: trimmedLastName,
                phone: trimmedPhone,
                location: trimmedLocation,
                postcode: trimmedPostcode,
            })

            if (typeof window !== "undefined") {
                localStorage.setItem("carmazium_user_location", trimmedLocation)
                sessionStorage.removeItem("pending_verification_email")
                sessionStorage.removeItem(ONBOARDING_DRAFT_KEY)
            }

            await refreshProfile()
            const target = sellReturn()
            router.replace(target
                ? `/auth/registration-complete?sellReturn=${encodeURIComponent(target)}`
                : "/auth/registration-complete")
        } catch (err: any) {
            setError(err?.message || "Failed to complete your account. Please try again.")
        } finally {
            setSaving(false)
        }
    }

    if (isVerifiedAdmin) {
        return (
            <div role="status" className="flex min-h-screen items-center justify-center bg-slate-950 text-white">
                <Loader2 className="mr-3 h-8 w-8 animate-spin text-primary" aria-hidden="true" />
                Opening administrator dashboard...
            </div>
        )
    }

    if (loading && user) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-slate-900">
                <Loader2 className="animate-spin text-primary h-12 w-12" />
            </div>
        )
    }

    return (
        <div className="min-h-screen bg-slate-900 pt-24 pb-12 px-5 relative overflow-hidden">
            <div className="absolute top-0 right-0 w-1/2 h-full bg-[url('/assets/images/live-auction-hero.webp')] bg-cover opacity-20" />

            <div className="relative z-10 mx-auto w-full max-w-2xl">
                <div className="mb-7 text-center">
                    <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-primary/25 bg-primary/10">
                        <ShieldCheck className="h-7 w-7 text-primary" />
                    </div>
                    <h1 className="text-3xl font-black font-heading text-white tracking-tight">Complete Your Account</h1>
                    <p className="mt-2 text-sm text-gray-400">
                        One short form with the essential details we need to keep CarMazium accounts complete and genuine.
                    </p>
                </div>

                <section className="rounded-2xl border border-white/10 bg-white/5 backdrop-blur-md p-6 sm:p-8">
                    {!isVerified && (
                        <div className="mb-6 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] p-4">
                            <div className="flex items-start gap-3">
                                <Mail className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
                                <div className="min-w-0 flex-1">
                                    <h2 className="font-bold text-white">Verify your email</h2>
                                    <p className="mt-1 text-sm leading-relaxed text-gray-300">
                                        If this is a new or unverified account, a verification link will be sent to <span className="font-semibold text-white">{accountEmail || "your email address"}</span>. You can fill this form now, but email verification is required before it can be submitted.
                                        {" "}Unused signups that remain unverified are automatically removed after 30 days. You can register again if your signup expires.
                                    </p>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        className="mt-3 gap-2 border-white/15 text-white hover:bg-white/5"
                                        onClick={handleResendEmail}
                                        disabled={resending || resendCooldown > 0 || !accountEmail}
                                    >
                                        {resending ? (
                                            <><Loader2 className="h-4 w-4 animate-spin" /> Sending…</>
                                        ) : resendCooldown > 0 ? (
                                            <><RefreshCw className="h-4 w-4" /> Resend in {resendCooldown}s</>
                                        ) : (
                                            <><RefreshCw className="h-4 w-4" /> Resend Verification Email</>
                                        )}
                                    </Button>
                                    <Button type="button" variant="outline" className="mt-3 ml-2 border-white/15 text-white"
                                        onClick={handleCheckVerification} disabled={checkingVerification}>
                                        {checkingVerification ? "Checking…" : "I've verified — continue"}
                                    </Button>
                                    <p className="mt-3 text-sm leading-relaxed text-gray-300">
                                        Check spam and make sure your mailbox has free storage. Use the newest verification link.
                                        If you used Apple Hide My Email, check the inbox Apple forwards to.
                                    </p>
                                    <Link href="/auth/verify-email" className="mt-2 inline-block text-sm text-sky-300 underline">
                                        Help with verification or an incorrect email address
                                    </Link>
                                </div>
                            </div>
                        </div>
                    )}

                    {isVerified && (
                        <div className="mb-6 flex items-center gap-2 rounded-xl border border-emerald-400/25 bg-emerald-400/[0.07] px-4 py-3 text-sm text-emerald-200">
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                            Email verified. Complete the required details below to continue.
                        </div>
                    )}

                    {resendSuccess && (
                        <div className="mb-6 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                            Link requested if eligible. Check your inbox and spam folder. If you already have an account, sign in or reset your password.
                        </div>
                    )}

                    {error && (
                        <div className="mb-6 rounded-xl border border-red-500/40 bg-red-500/15 p-3 text-sm text-red-200">
                            {error}
                        </div>
                    )}

                    <form onSubmit={handleSubmit} className="space-y-5">
                    {terms?.accountNotice&&<div className="my-4 space-y-3"><p>{terms.accountNotice.text}</p><a href={terms.accountNotice.partnerPrivacyUrl} target="_blank" rel="noopener noreferrer" className="underline">SimpleDMS BuySmart privacy notice</a></div>}{(!terms?.accepted || (terms && needsAccountNotice(terms))) && <label className="my-5 flex gap-3"><input type="checkbox" checked={termsAccepted} onChange={e=>setTermsAccepted(e.target.checked)}/><span>{terms?.accepted?"My Terms acceptance is already saved. I have read the ":"I have read and agree to the "}<Link href="/terms" target="_blank" className="underline">Terms and Conditions</Link>, including public vehicle photograph permissions, {terms?.accountNotice?"acknowledge the BuySmart account notice above, and ":""}acknowledge the <Link href="/privacy-policy" target="_blank" className="underline">Privacy Policy</Link>.</span></label>}

                        <div className="grid gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                                <label htmlFor="firstName" className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-gray-300">
                                    <UserIcon className="h-3.5 w-3.5" /> First Name
                                </label>
                                <Input
                                    id="firstName"
                                    type="text"
                                    autoComplete="given-name"
                                    required
                                    value={firstName}
                                    onChange={event => setFirstName(event.target.value)}
                                    placeholder="John"
                                    className="bg-slate-900/60 border-white/10 text-white placeholder:text-slate-300"
                                />
                            </div>
                            <div className="space-y-2">
                                <label htmlFor="lastName" className="text-xs font-bold uppercase tracking-wide text-gray-300">Last Name</label>
                                <Input
                                    id="lastName"
                                    type="text"
                                    autoComplete="family-name"
                                    required
                                    value={lastName}
                                    onChange={event => setLastName(event.target.value)}
                                    placeholder="Doe"
                                    className="bg-slate-900/60 border-white/10 text-white placeholder:text-slate-300"
                                />
                            </div>
                        </div>

                        <div className="space-y-2">
                            <label htmlFor="email" className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-gray-300">
                                <Mail className="h-3.5 w-3.5" /> Email Address
                            </label>
                            <Input
                                id="email"
                                type="email"
                                value={accountEmail}
                                readOnly
                                aria-readonly="true"
                                className="cursor-not-allowed bg-slate-950/70 border-white/10 text-gray-400"
                                placeholder="you@example.com"
                            />
                            <p className="text-[11px] text-gray-500">Your account email is shown for reference and cannot be changed here.</p>
                        </div>

                        <div className="space-y-2">
                            <label htmlFor="phone" className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-gray-300">
                                <Phone className="h-3.5 w-3.5" /> Phone Number
                            </label>
                            <Input
                                id="phone"
                                type="tel"
                                autoComplete="tel"
                                required
                                value={phone}
                                onChange={event => setPhone(event.target.value)}
                                placeholder="07123 456789"
                                className="bg-slate-900/60 border-white/10 text-white placeholder:text-slate-300"
                            />
                        </div>

                        <div className="grid gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                                <label htmlFor="location" className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-gray-300">
                                    <MapPin className="h-3.5 w-3.5" /> City / Location
                                </label>
                                <Input
                                    id="location"
                                    type="text"
                                    autoComplete="address-level2"
                                    required
                                    value={location}
                                    onChange={event => setLocation(event.target.value)}
                                    placeholder="Birmingham"
                                    className="bg-slate-900/60 border-white/10 text-white placeholder:text-slate-300"
                                />
                            </div>
                            <div className="space-y-2">
                                <label htmlFor="postcode" className="text-xs font-bold uppercase tracking-wide text-gray-300">Postcode</label>
                                <Input
                                    id="postcode"
                                    type="text"
                                    autoComplete="postal-code"
                                    required
                                    value={postcode}
                                    onChange={event => setPostcode(event.target.value.toUpperCase())}
                                    placeholder="B1 1AA"
                                    className="bg-slate-900/60 border-white/10 text-white placeholder:text-slate-300"
                                />
                            </div>
                        </div>

                        <div className="rounded-xl border border-white/5 bg-slate-950/40 px-4 py-3 text-xs leading-relaxed text-gray-400">
                            All fields are required. This setup cannot be skipped because CarMazium requires complete basic account-holder details before dashboard access.
                        </div>

                        <Button
                            type="submit"
                            size="lg"
                            className="w-full"
                            disabled={saving || !isVerified}
                        >
                            {saving ? (
                                <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving…</>
                            ) : isVerified ? (
                                "Complete My Account"
                            ) : (
                                "Verify Email to Complete"
                            )}
                        </Button>
                    </form>
                </section>
            </div>
        </div>
    )
}
