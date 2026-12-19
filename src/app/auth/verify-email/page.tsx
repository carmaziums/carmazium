"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Mail, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Input } from "@/components/ui/Input"
import { useAuth } from "@/context/AuthContext"
import { friendlyAuthError } from "@/lib/authErrors"

export default function VerifyEmailHelpPage() {
    const { user } = useAuth()
    const [email, setEmail] = useState("")
    const [sending, setSending] = useState(false)
    const [cooldown, setCooldown] = useState(0)
    const [message, setMessage] = useState("")
    const [error, setError] = useState("")

    useEffect(() => {
        setEmail(user?.email || sessionStorage.getItem("pending_verification_email") || "")
    }, [user?.email])

    useEffect(() => {
        if (cooldown <= 0) return
        const timer = setTimeout(() => setCooldown(previous => previous - 1), 1000)
        return () => clearTimeout(timer)
    }, [cooldown])

    const resend = async (event: React.FormEvent) => {
        event.preventDefault()
        if (sending || cooldown > 0 || user?.email_confirmed_at) return
        setSending(true)
        setError("")
        setMessage("")
        try {
            const address = email.trim()
            const apiBase = (process.env.NEXT_PUBLIC_API_URL || "https://carmazium-hjoh9w.fly.dev").replace(/\/$/, "")
            const response = await fetch(`${apiBase}/auth/send-verification`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    email: address,
                    redirectTo: `${window.location.origin}/auth/callback?redirect_to=%2Fauth%2Fonboarding`,
                }),
                signal: AbortSignal.timeout(15000),
            })
            if (!response.ok) throw { status: response.status }
            sessionStorage.setItem("pending_verification_email", address)
            setCooldown(600)
            setMessage("If an eligible unverified account exists, a new link has been requested. Check your inbox and spam folder. If you already have an account, sign in or reset your password.")
        } catch (err) {
            setError(friendlyAuthError(err, "We couldn't request the email just now. Please try again shortly or contact support."))
        } finally {
            setSending(false)
        }
    }

    return (
        <main className="min-h-screen bg-slate-950 px-5 pb-16 pt-28 text-white">
            <section className="mx-auto max-w-lg rounded-2xl border border-white/10 bg-slate-900 p-6 sm:p-8">
                <Mail className="mb-4 h-8 w-8 text-primary" aria-hidden="true" />
                <h1 className="text-2xl font-bold">Help verifying your email</h1>
                {user?.email_confirmed_at ? (
                    <div className="mt-5 space-y-3">
                        <p role="status">Your email is already verified. You can continue with your account.</p>
                        <Link href="/auth/onboarding" className="inline-block text-sky-300 underline">Continue to your account</Link>
                    </div>
                ) : (
                    <form onSubmit={resend} className="mt-5 space-y-4">
                        <p className="text-sm leading-6 text-slate-300">For email and password accounts, request a fresh link using the email address you registered with.</p>
                        <label className="block text-sm font-medium" htmlFor="verification-email">Your account email</label>
                        <Input id="verification-email" type="email" autoComplete="email" required maxLength={254}
                            value={email} onChange={event => setEmail(event.target.value)}
                            className="border-white/20 bg-slate-950 text-white" />
                        <Button type="submit" disabled={sending || cooldown > 0} className="w-full">
                            {sending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Requesting…</>
                                : cooldown > 0 ? `Request again in ${cooldown}s` : "Send a new verification link"}
                        </Button>
                        {message && <p role="status" className="text-sm leading-6 text-emerald-300">{message}</p>}
                        {error && <p role="alert" className="text-sm leading-6 text-red-300">{error}</p>}
                    </form>
                )}
                <div className="mt-6 space-y-4 border-t border-white/10 pt-5 text-sm leading-6 text-slate-300">
                    <p><strong className="text-white">Verify within 30 days.</strong> Unused email signups that remain unverified are automatically removed after 30 days. You can register again if your signup expires.</p>
                    <p><strong className="text-white">Signed up with Apple or Google?</strong> Use the same sign-in button again. Apple Hide My Email is supported; you do not need to reveal your personal email. Account emails go to the inbox Apple forwards to.</p>
                    <p><strong className="text-white">Email still missing?</strong> Check spam and mailbox storage. A full inbox cannot receive a new verification message until space is available. Older links may stop working after you request a new one.</p>
                    <p><strong className="text-white">Wrong email or no access to that inbox?</strong> Contact support for help recovering your existing account. Entering a different email above does not change your account email.</p>
                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                        <Link href="/auth/login" className="text-sky-300 underline">Back to sign in</Link>
                        <Link href="/contact" className="text-sky-300 underline">Contact support</Link>
                    </div>
                </div>
            </section>
        </main>
    )
}
