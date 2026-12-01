"use client";
import { useCallback, useEffect, useState } from "react";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { apiClient } from "@/lib/apiClient";

type Config = {
  enabled: boolean;
  maxDurationSeconds: number;
  maxConcurrentCalls: number;
  dailyBudgetMicros: number;
  monthlyBudgetMicros: number;
};
type Call = {
  id: string;
  status: string;
  outcome: string;
  summary: string;
  estimatedAiMicros: number;
  reservedMicros: number;
  turns: number;
  startedAt: string;
  endedAt: string | null;
};
type Ticket = {
  id: string;
  kind: string;
  category: string;
  status: string;
  createdAt: string;
};
type State = {
  ready: boolean;
  checks: Record<string, boolean>;
  config: Config | null;
  calls: Call[];
  tickets: Ticket[];
  budgets: { day: string; reservedMicros: number }[];
  aiReservationMicros: number;
};
const dollars = (value: number) =>
  new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 4,
  }).format(value / 1e6);
const checkNames: Record<string, string> = {
  storage: "Call storage verified",
  liveAuthorised: "Live answering authorised",
  apiKey: "AI connection configured",
  webhookSecret: "Webhook authentication configured",
  gatewayTested: "Gateway and fallback tested",
  costsApproved: "Provider costs approved",
  privacyReviewed: "Privacy review completed",
  endToEndTested: "End-to-end call tests passed",
  transferDestination: "Human transfer destination configured",
  gatewayCostBound: "Carrier spending bound configured",
};
export default function TelephoneAdminPage() {
  const [data, setData] = useState<State | null>(null);
  const [form, setForm] = useState<Config | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [contact, setContact] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    try {
      const result = await apiClient<State>("/admin/telephone");
      setData(result);
      setForm(result.config);
      setError("");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Unable to load telephone controls",
      );
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function action(path: string, method = "POST", body?: unknown) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await apiClient(path, {
        method,
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      await load();
      setNotice("Saved and verified by the server.");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "The action could not be completed",
      );
    } finally {
      setBusy(false);
    }
  }
  async function showContact(id: string) {
    setError("");
    try {
      const result = await apiClient<{ phone: string | null }>(
        `/admin/telephone/tickets/${id}/contact`,
        { method: "POST" },
      );
      setContact((previous) => ({
        ...previous,
        [id]: result.phone || "No verified phone available",
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Contact unavailable");
    }
  }
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <DashboardSidebar role="admin" />
      <main className="lg:ml-72 p-6 md:p-10 space-y-7 max-w-[1500px]">
        <div className="flex flex-wrap gap-4 items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold">AI Telephone Assistant</h1>
            <p className="mt-2">
              Call controls, support requests and usage for CarMazium.
            </p>
          </div>
          <button
            className="border rounded-lg px-4 py-2"
            onClick={() => void load()}
            disabled={busy}
          >
            Refresh
          </button>
        </div>
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 text-red-800 p-4">
            {error}
          </p>
        )}
        {notice && (
          <p
            role="status"
            className="rounded-lg bg-green-50 text-green-800 p-4"
          >
            {notice}
          </p>
        )}
        {!data && !error && <p role="status">Loading telephone controls…</p>}
        {data && (
          <>
            <section className="rounded-xl border bg-white dark:bg-slate-900 p-6 space-y-4">
              <div className="flex flex-wrap justify-between gap-4">
                <div>
                  <h2 className="text-xl font-semibold">
                    {data.config?.enabled && data.ready
                      ? "Assistant enabled"
                      : "Assistant disabled"}
                  </h2>
                  <p>
                    Recording and transcript storage are off. Call history and
                    tickets are retained for 7 days.
                  </p>
                </div>
                <button
                  disabled={busy || !data.config}
                  onClick={() => void action("/admin/telephone/shutdown")}
                  className="rounded-lg bg-red-700 text-white px-5 py-3 disabled:opacity-50"
                >
                  Emergency shutdown
                </button>
              </div>
              <p>
                Shutdown blocks new AI calls and requests termination of active
                calls. Carrier fallback must be tested separately.
              </p>
              <ul className="grid md:grid-cols-2 gap-2">
                {Object.entries(data.checks).map(([key, ready]) => (
                  <li key={key}>
                    {checkNames[key] || key}:{" "}
                    <strong>{ready ? "Ready" : "Pending"}</strong>
                  </li>
                ))}
              </ul>
            </section>
            <section className="rounded-xl border bg-white dark:bg-slate-900 p-6 space-y-4">
              <h2 className="text-xl font-semibold">
                Limits and configuration
              </h2>
              <p>
                Budgets are in US dollars. Each admitted call reserves{" "}
                {dollars(data.aiReservationMicros)} for AI plus the configured
                carrier bound. Reservations are conservative safety allowances,
                not actual charges, and are not automatically released. AI usage
                below is an upper estimate; provider invoices remain
                authoritative.
              </p>
              <p>
                This month reserved:{" "}
                <strong>
                  {dollars(
                    data.budgets.reduce(
                      (sum, day) => sum + day.reservedMicros,
                      0,
                    ),
                  )}
                </strong>
                . Carrier charges, tax and currency conversion are not
                represented as actual costs here.
              </p>
              {form ? (
                <form
                  className="space-y-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void action("/admin/telephone/config", "PATCH", form);
                  }}
                >
                  <div className="grid md:grid-cols-2 gap-4">
                    {(
                      [
                        {
                          key: "maxDurationSeconds",
                          label: "Maximum call duration (seconds)",
                          min: 30,
                          max: 300,
                          scale: 1,
                        },
                        {
                          key: "maxConcurrentCalls",
                          label: "Concurrent calls",
                          min: 1,
                          max: 5,
                          scale: 1,
                        },
                        {
                          key: "dailyBudgetMicros",
                          label: "Daily budget (USD)",
                          min: 0,
                          max: 1000,
                          scale: 1e6,
                        },
                        {
                          key: "monthlyBudgetMicros",
                          label: "Monthly budget (USD)",
                          min: 0,
                          max: 1000,
                          scale: 1e6,
                        },
                      ] as const
                    ).map((field) => (
                      <label key={field.key} className="flex flex-col gap-2">
                        {field.label}
                        <input
                          required
                          type="number"
                          min={field.min}
                          max={field.max}
                          step={field.scale === 1 ? 1 : 0.01}
                          value={form[field.key] / field.scale}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              [field.key]: Math.round(
                                Number(e.target.value) * field.scale,
                              ),
                            })
                          }
                          className="border rounded-lg p-3 bg-transparent"
                        />
                      </label>
                    ))}
                  </div>
                  <label className="flex gap-3 items-center">
                    <input
                      type="checkbox"
                      checked={form.enabled}
                      disabled={!data.ready}
                      onChange={(e) =>
                        setForm({ ...form, enabled: e.target.checked })
                      }
                    />
                    Enable assistant after all activation checks pass
                  </label>
                  <button
                    disabled={busy}
                    className="rounded-lg bg-slate-900 text-white dark:bg-white dark:text-slate-900 px-5 py-3"
                  >
                    Save configuration
                  </button>
                </form>
              ) : (
                <p>Storage setup is pending. Live calls cannot be enabled.</p>
              )}
            </section>
            <section className="rounded-xl border bg-white dark:bg-slate-900 p-6 space-y-4">
              <h2 className="text-xl font-semibold">
                Support tickets and callbacks
              </h2>
              <p>
                Up to 100 open requests. Resolve requests within the 7-day
                retention period. Callback contact access is audited.
              </p>
              {!data.tickets.length ? (
                <p>No open telephone requests.</p>
              ) : (
                <ul className="space-y-4">
                  {data.tickets.map((ticket) => (
                    <li
                      key={ticket.id}
                      className="border rounded-lg p-4 space-y-2"
                    >
                      <p className="font-semibold">
                        {ticket.category} ·{" "}
                        {ticket.kind === "request_callback"
                          ? "Callback requested"
                          : "Support ticket"}
                      </p>
                      <p className="text-sm break-all">
                        {ticket.id} ·{" "}
                        {new Date(ticket.createdAt).toLocaleString("en-GB")}
                      </p>
                      <div className="flex flex-wrap gap-4">
                        {ticket.kind === "request_callback" && (
                          <button
                            onClick={() => void showContact(ticket.id)}
                            className="underline"
                          >
                            Show verified callback number
                          </button>
                        )}
                        <button
                          disabled={busy}
                          onClick={() =>
                            void action(
                              `/admin/telephone/tickets/${ticket.id}/resolve`,
                            )
                          }
                          className="underline"
                        >
                          Mark resolved
                        </button>
                      </div>
                      {contact[ticket.id] && <p>{contact[ticket.id]}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="rounded-xl border bg-white dark:bg-slate-900 p-6 space-y-4">
              <h2 className="text-xl font-semibold">Recent calls</h2>
              <p>
                Latest 100 calls. Summaries contain structured outcomes only,
                without conversation transcripts.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr>
                      {[
                        "Started",
                        "Status",
                        "Outcome / summary",
                        "AI estimate",
                        "Reserved",
                      ].map((label) => (
                        <th key={label} className="p-3 border-b">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.calls.map((call) => (
                      <tr key={call.id}>
                        <td className="p-3 border-b whitespace-nowrap">
                          {new Date(call.startedAt).toLocaleString("en-GB")}
                        </td>
                        <td className="p-3 border-b">{call.status}</td>
                        <td className="p-3 border-b">
                          {call.outcome}
                          <p className="text-sm">{call.summary}</p>
                        </td>
                        <td className="p-3 border-b">
                          {dollars(call.estimatedAiMicros)}
                        </td>
                        <td className="p-3 border-b">
                          {dollars(call.reservedMicros)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!data.calls.length && (
                <p>No telephone calls have been recorded.</p>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
