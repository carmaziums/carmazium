"use client";
import { useState } from "react";
import Link from "next/link";
import { apiClient } from "@/lib/apiClient";
export default function TelephoneVerificationPage() {
  const [code, setCode] = useState(""),
    [consent, setConsent] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(revoke = false) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await apiClient("/telephone/pair", {
        method: revoke ? "DELETE" : "POST",
        ...(revoke
          ? {}
          : {
              body: JSON.stringify({
                code: code.replace(/\s/g, "").toUpperCase(),
              }),
            }),
      });
      setMessage(
        revoke
          ? "Telephone account access revoked."
          : "Your current call is connected to your account for up to five minutes.",
      );
      setCode("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to verify your call");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="max-w-xl mx-auto px-6 py-16 space-y-6">
      <Link href="/dashboard" className="underline">
        Back to dashboard
      </Link>
      <h1 className="text-3xl font-bold">Verify your CarMazium call</h1>
      <p>
        Sign in to your own account, then enter the call pairing code spoken by
        the CarMazium AI assistant. This grants temporary access to your account
        permissions, your listings and your seller auction status.
      </p>
      <p className="font-semibold">
        Only do this during a call you started to CarMazium. Never share your
        password, login code, payment details or this screen with a caller.
      </p>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (consent) void submit();
        }}
      >
        <label className="flex flex-col gap-2">
          Call pairing code
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="off"
            maxLength={24}
            required
            pattern="[A-Fa-f0-9\s]{16,24}"
            className="border rounded-lg p-3 bg-transparent font-mono"
          />
        </label>
        <label className="flex gap-3">
          <input
            type="checkbox"
            required
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          I am currently speaking to the CarMazium AI assistant and authorise it
          to read my account information during this call.
        </label>
        <button
          disabled={busy || !consent}
          className="rounded-lg bg-slate-900 text-white px-5 py-3 disabled:opacity-50"
        >
          Verify this call
        </button>
      </form>
      <button
        disabled={busy}
        onClick={() => void submit(true)}
        className="underline"
      >
        Revoke telephone account access
      </button>
      {message && <p role="status">{message}</p>}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <p>
        No payments, bids or account changes can be made by the assistant.{" "}
        <Link className="underline" href="/privacy-policy">
          Privacy policy
        </Link>
      </p>
    </main>
  );
}
