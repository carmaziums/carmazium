"use client";
import * as React from "react";
import Link from "next/link";
import { apiClient } from "@/lib/apiClient";

type Report = {
  fromDay: string;
  toDay: string;
  previousFrom: string;
  previousTo: string;
  generatedAt: string;
  current: Record<string, number>;
  previous: Record<string, number>;
  snapshot: Record<string, number>;
  limitations: string[];
};
const labels: Record<string, string> = {
  newAccounts: "New accounts",
  uniqueBidders: "Unique bidding accounts",
  ownerRelatedBidders: "Owner-related bidding accounts",
  otherBiddingAccounts: "Other bidding accounts (classification pending)",
  ownerRelatedWaivedCommissions: "Owner-related waived commissions",
  blockedInvalidEmailAddresses: "Confirmed invalid email addresses blocked",
  senderAuthorisationFailures: "Sender-authorisation delivery failures",
  deliveryMonitorErrors: "Email delivery monitors requiring attention",
  zeroBidderAuctions: "Auctions with no bidders",
  oneBidderAuctions: "Auctions with one bidder",
  competitiveAuctions: "Auctions with multiple bidders",
  auctionWins: "Recorded auction wins",
  expiredProvisionalOffers: "Expired provisional offers",
  handoverApprovals: "Approved handovers",
  paidCommissionCount: "Paid auction commissions",
  paidCommissionGBP: "Auction commission receipts",
  waivedCommissionCount: "Explicitly waived commissions",
  unclassifiedZeroCommissionCount: "Other zero-value commissions",
  retailFeesGBP: "Retail advertising receipts",
  hpiRevenueGBP: "HPI receipts",
  verificationFeesGBP: "Verification receipts",
  recordedSellerBonusesGBP: "Recorded seller bonus expenditure",
  manuallyConfirmedBonuses: "Manually confirmed bonuses",
  serviceFeesGBP: "Recorded service platform fees",
  failedPaymentRecords: "Failed payment records",
  pendingPaymentRecords: "Pending payment records",
  accounts: "Active accounts",
  emailVerifiedAccounts: "Email-verified accounts",
  registeredDealers: "Registered dealer profiles",
  verifiedDealers: "Verified dealer profiles",
  dealerRoleMismatches: "Verified dealers with permission mismatches",
  activeRetailListings: "Active retail listings",
  activeAuctionListings: "Active auctions",
  unlimitedPurchaseExemptions: "Unlimited purchase exemptions",
};
function value(key: string, n: number) {
  return key.endsWith("GBP")
    ? new Intl.NumberFormat("en-GB", {
        style: "currency",
        currency: "GBP",
      }).format(n)
    : n.toLocaleString("en-GB");
}
export default function CommercialPage() {
  const [month, setMonth] = React.useState(
    new Date().toISOString().slice(0, 7),
  );
  const [from, setFrom] = React.useState(month + "-01");
  const [to, setTo] = React.useState(new Date().toISOString().slice(0, 10));
  const [report, setReport] = React.useState<Report | null>(null);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  async function load() {
    setBusy(true);
    setError("");
    try {
      const r = await apiClient<{ data: Report }>(
        `/admin/commercial-performance?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      );
      setReport(r.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Report unavailable");
    } finally {
      setBusy(false);
    }
  }
  function selectMonth(m: string) {
    setMonth(m);
    if (!/^\d{4}-\d{2}$/.test(m)) return;
    setFrom(m + "-01");
    const [y, n] = m.split("-").map(Number);
    setTo(new Date(Date.UTC(y, n, 0)).toISOString().slice(0, 10));
  }
  function download() {
    if (!report) return;
    const rows = [
      ["Metric", "Current period", "Comparison period"],
      ...Object.entries(report.current).map(([k, v]) => [
        labels[k] || k,
        String(v),
        String(report.previous[k] ?? ""),
      ]),
      [
        "Period",
        report.fromDay + " to " + report.toDay,
        report.previousFrom + " to " + report.previousTo,
      ],
      ["Snapshot captured", report.generatedAt, ""],
      ...Object.entries(report.snapshot).map(([k, v]) => [
        labels[k] || k,
        String(v),
        "",
      ]),
      ...report.limitations.map((v) => ["Limitation", v, ""]),
    ];
    const blob = new Blob(
      [
        rows
          .map((r) =>
            r.map((v) => '"' + v.replaceAll('"', '""') + '"').join(","),
          )
          .join("\r\n"),
      ],
      { type: "text/csv;charset=utf-8" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `CarMazium-commercial-${report.fromDay}-${report.toDay}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
  return (
    <main className="max-w-6xl mx-auto px-4 py-10 text-[var(--text-primary)]">
      <Link href="/dashboard/admin" className="underline">
        Admin dashboard
      </Link>
      <h1 className="text-3xl font-bold mt-6">Commercial performance</h1>
      <p className="mt-3 text-[var(--text-secondary)]">
        Participation, fees and recorded seller bonuses. This report does not
        establish net profit or bank cash flow.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
        className="flex flex-wrap gap-4 items-end my-8"
      >
        <label>
          Month
          <input
            className="block border rounded p-2 bg-[var(--bg-input)]"
            type="month"
            value={month}
            onChange={(e) => selectMonth(e.target.value)}
          />
        </label>
        <label>
          From
          <input
            required
            className="block border rounded p-2 bg-[var(--bg-input)]"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          To
          <input
            required
            className="block border rounded p-2 bg-[var(--bg-input)]"
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <button
          className="rounded bg-primary text-white px-5 py-3 disabled:opacity-50"
          disabled={busy}
        >
          {busy ? "Loading…" : "Load report"}
        </button>
        <button
          type="button"
          disabled={!report || busy}
          onClick={download}
          className="rounded border px-5 py-3 disabled:opacity-50"
        >
          Export CSV
        </button>
      </form>
      {error && (
        <p role="alert" className="text-red-500">
          {error}
        </p>
      )}
      {report && (
        <>
          <p className="mb-4">
            {report.fromDay} to {report.toDay}; comparison {report.previousFrom}{" "}
            to {report.previousTo}. Dates use UK time.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  <th className="p-3">Metric</th>
                  <th className="p-3 text-right">Selected period</th>
                  <th className="p-3 text-right">Previous period</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(report.current).map(([k, v]) => (
                  <tr
                    className="border-t border-[var(--border-default)]"
                    key={k}
                  >
                    <td className="p-3">{labels[k] || k}</td>
                    <td className="p-3 text-right tabular-nums">
                      {value(k, v)}
                    </td>
                    <td className="p-3 text-right tabular-nums">
                      {value(k, report.previous[k] ?? 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h2 className="text-xl font-bold mt-10 mb-4">
            Current marketplace snapshot
          </h2>
          <p className="mb-4">
            Captured {new Date(report.generatedAt).toLocaleString("en-GB")};
            these totals are current, regardless of the selected historical
            period.
          </p>
          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Object.entries(report.snapshot).map(([k, v]) => (
              <div
                key={k}
                className="border border-[var(--border-default)] rounded p-4"
              >
                <dt>{labels[k] || k}</dt>
                <dd className="text-2xl font-bold mt-2">{value(k, v)}</dd>
              </div>
            ))}
          </dl>
          <h2 className="text-xl font-bold mt-10 mb-4">
            Evidence and reconciliation limits
          </h2>
          <ul className="list-disc pl-5 space-y-3">
            {report.limitations.map((v) => (
              <li key={v}>{v}</li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
